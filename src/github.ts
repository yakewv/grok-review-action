import type { getOctokit } from '@actions/github';
import { REVIEW_MARKER } from './review.js';
import type {
  InlineComment,
  PublishInput,
  PublishResult,
  PullRequestContext,
  RemoteFile,
} from './types.js';

type GitHub = ReturnType<typeof getOctokit>;

export interface RepoTarget {
  owner: string;
  repo: string;
  pullNumber: number;
}

export interface CreateReviewRequest {
  owner: string;
  repo: string;
  pullNumber: number;
  commitId: string;
  body: string;
  comments: InlineComment[];
}

export interface GitHubClient {
  listFiles(target: RepoTarget): Promise<RemoteFile[]>;
  createReview(request: CreateReviewRequest): Promise<{ htmlUrl: string }>;
  listIssueComments(target: RepoTarget): Promise<Array<{ id: number; body: string }>>;
  createIssueComment(target: RepoTarget, body: string): Promise<{ htmlUrl: string }>;
  updateIssueComment(target: RepoTarget, commentId: number, body: string): Promise<{ htmlUrl: string }>;
}

export function createGitHubClient(octokit: GitHub): GitHubClient {
  return {
    async listFiles(target) {
      const files = await octokit.paginate(octokit.rest.pulls.listFiles, buildListFilesParams(target));
      return files.map((file) => ({
        filename: file.filename,
        status: file.status,
        ...(file.previous_filename ? { previousFilename: file.previous_filename } : {}),
        patch: file.patch ?? null,
        additions: file.additions,
        deletions: file.deletions,
        changes: file.changes,
      }));
    },
    async createReview(request) {
      const response = await octokit.rest.pulls.createReview(buildCreateReviewParams(request));
      return { htmlUrl: response.data.html_url };
    },
    async listIssueComments(target) {
      const comments = await octokit.paginate(octokit.rest.issues.listComments, {
        owner: target.owner,
        repo: target.repo,
        issue_number: target.pullNumber,
        per_page: 100,
      });
      return comments.map((comment) => ({ id: comment.id, body: comment.body ?? '' }));
    },
    async createIssueComment(target, body) {
      const response = await octokit.rest.issues.createComment({
        owner: target.owner,
        repo: target.repo,
        issue_number: target.pullNumber,
        body,
      });
      return { htmlUrl: response.data.html_url };
    },
    async updateIssueComment(target, commentId, body) {
      const response = await octokit.rest.issues.updateComment({
        owner: target.owner,
        repo: target.repo,
        comment_id: commentId,
        body,
      });
      return { htmlUrl: response.data.html_url };
    },
  };
}

export function buildListFilesParams(target: RepoTarget): {
  owner: string;
  repo: string;
  pull_number: number;
  per_page: number;
} {
  return {
    owner: target.owner,
    repo: target.repo,
    pull_number: target.pullNumber,
    per_page: 100,
  };
}

export function buildCreateReviewParams(request: CreateReviewRequest): {
  owner: string;
  repo: string;
  pull_number: number;
  commit_id: string;
  event: 'COMMENT';
  body: string;
  comments?: Array<{ path: string; body: string; line: number; side: 'LEFT' | 'RIGHT' }>;
} {
  return {
    owner: request.owner,
    repo: request.repo,
    pull_number: request.pullNumber,
    commit_id: request.commitId,
    event: 'COMMENT',
    body: request.body,
    ...(request.comments.length > 0
      ? {
          comments: request.comments.map((comment) => ({
            path: comment.path,
            body: comment.body,
            line: comment.line,
            side: comment.side,
          })),
        }
      : {}),
  };
}

export async function publishFindings(client: GitHubClient, input: PublishInput & RepoTarget): Promise<PublishResult> {
  const target = { owner: input.owner, repo: input.repo, pullNumber: input.pullNumber };
  if (input.delivery === 'comment') {
    const comment = await upsertSummaryComment(client, target, input.body);
    return { delivery: 'comment', url: comment.htmlUrl, inlineCount: 0 };
  }

  try {
    const review = await client.createReview({
      ...target,
      commitId: input.commitId,
      body: input.body,
      comments: input.comments,
    });
    return { delivery: 'review', url: review.htmlUrl, inlineCount: input.comments.length };
  } catch (error) {
    const status = statusOf(error);
    if (status === 401 || status === 403) {
      throw new Error(
        `${describeGitHubError(error)} Grant the workflow permissions contents: read and pull-requests: write, and pass github-token from github.token.`,
      );
    }
    if (status === 422 && input.comments.length > 0) {
      try {
        const review = await client.createReview({
          ...target,
          commitId: input.commitId,
          body: `${input.body}\n\n_Inline comments were omitted because GitHub rejected at least one line. The findings above are unchanged._`,
          comments: [],
        });
        return { delivery: 'review', url: review.htmlUrl, inlineCount: 0 };
      } catch (retryError) {
        if (statusOf(retryError) !== 422) throw githubFailure(retryError);
      }
    } else if (status !== 422) {
      throw githubFailure(error);
    }

    const comment = await upsertSummaryComment(client, target, input.body);
    return { delivery: 'comment', url: comment.htmlUrl, inlineCount: 0 };
  }
}

export function readPullRequestContext(
  payload: unknown,
  repo: { owner: string; repo: string },
): PullRequestContext | null {
  if (!isRecord(payload) || !isRecord(payload.pull_request)) return null;
  const pull = payload.pull_request;
  const head = isRecord(pull.head) ? pull.head : undefined;
  const base = isRecord(pull.base) ? pull.base : undefined;
  const headSha = head && typeof head.sha === 'string' ? head.sha : '';
  if (typeof pull.number !== 'number' || !Number.isInteger(pull.number) || pull.number <= 0 || !headSha) {
    return null;
  }
  return {
    owner: repo.owner,
    repo: repo.repo,
    number: pull.number,
    title: typeof pull.title === 'string' ? pull.title : '',
    body: typeof pull.body === 'string' ? pull.body : '',
    headSha,
    baseRef: base && typeof base.ref === 'string' ? base.ref : '',
    headRef: head && typeof head.ref === 'string' ? head.ref : '',
    htmlUrl: typeof pull.html_url === 'string' ? pull.html_url : '',
  };
}

async function upsertSummaryComment(
  client: GitHubClient,
  target: RepoTarget,
  body: string,
): Promise<{ htmlUrl: string }> {
  const comments = await client.listIssueComments(target);
  const existing = comments.find((comment) => comment.body.trimStart().startsWith(REVIEW_MARKER));
  if (existing) return client.updateIssueComment(target, existing.id, body);
  return client.createIssueComment(target, body);
}

function githubFailure(error: unknown): Error {
  return new Error(describeGitHubError(error));
}

export function describeGitHubError(error: unknown): string {
  const status = statusOf(error);
  const message = error instanceof Error ? error.message : String(error);
  const prefix = status ? `GitHub API returned ${status}. ` : 'GitHub API request failed. ';
  return `${prefix}${message}`.slice(0, 700);
}

export function statusOf(error: unknown): number | undefined {
  if (typeof error === 'object' && error !== null && 'status' in error) {
    const status = (error as { status: unknown }).status;
    if (typeof status === 'number') return status;
  }
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
