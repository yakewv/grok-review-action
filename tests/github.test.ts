import { describe, expect, it } from 'vitest';
import {
  buildCreateReviewParams,
  buildListFilesParams,
  publishFindings,
  readPullRequestContext,
  type GitHubClient,
} from '../src/github.js';
import { REVIEW_MARKER } from '../src/review.js';
import type { PublishInput } from '../src/types.js';

function target() {
  return { owner: 'yakewv', repo: 'example', pullNumber: 8 };
}

function reviewInput(overrides: Partial<PublishInput> = {}): PublishInput & ReturnType<typeof target> {
  return {
    ...target(),
    delivery: 'review',
    body: `${REVIEW_MARKER}\n\n## Grok review\n\nNo findings.`,
    commitId: 'deadbeef',
    comments: [{ path: 'src/a.ts', line: 4, side: 'RIGHT', body: '**warning** · check this' }],
    ...overrides,
  };
}

describe('GitHub payload builders', () => {
  it('lists files with pagination size 100', () => {
    expect(buildListFilesParams(target())).toEqual({
      owner: 'yakewv',
      repo: 'example',
      pull_number: 8,
      per_page: 100,
    });
  });

  it('submits a COMMENT review and omits the comments array when there are none', () => {
    const withComments = buildCreateReviewParams({
      ...target(),
      commitId: 'abc',
      body: 'body',
      comments: [{ path: 'src/a.ts', line: 3, side: 'LEFT', body: 'deleted check' }],
    });
    expect(withComments.event).toBe('COMMENT');
    expect(withComments.commit_id).toBe('abc');
    expect(withComments.comments).toEqual([
      { path: 'src/a.ts', line: 3, side: 'LEFT', body: 'deleted check' },
    ]);

    const summary = buildCreateReviewParams({ ...target(), commitId: 'abc', body: 'body', comments: [] });
    expect(summary.event).toBe('COMMENT');
    expect(summary).not.toHaveProperty('comments');
  });
});

describe('readPullRequestContext', () => {
  it('reads the pull request fields and keeps the repository from the Actions context', () => {
    const context = readPullRequestContext(
      {
        pull_request: {
          number: 8,
          title: 'Add a check',
          body: null,
          html_url: 'https://github.com/other/example/pull/8',
          head: { sha: 'abc123', ref: 'feature' },
          base: { ref: 'main' },
        },
        repository: { name: 'spoofed', owner: { login: 'attacker' } },
      },
      { owner: 'yakewv', repo: 'example' },
    );
    expect(context).toMatchObject({
      owner: 'yakewv',
      repo: 'example',
      number: 8,
      title: 'Add a check',
      body: '',
      headSha: 'abc123',
      headRef: 'feature',
      baseRef: 'main',
    });
  });

  it('returns null when the event is not a pull request', () => {
    expect(readPullRequestContext({ action: 'opened' }, { owner: 'yakewv', repo: 'example' })).toBeNull();
    expect(
      readPullRequestContext(
        { pull_request: { number: 1, head: {} } },
        { owner: 'yakewv', repo: 'example' },
      ),
    ).toBeNull();
  });
});

describe('publishFindings', () => {
  function client(overrides: Partial<GitHubClient> = {}): GitHubClient & {
    reviews: unknown[];
    created: string[];
    updated: string[];
  } {
    const state = { reviews: [] as unknown[], created: [] as string[], updated: [] as string[] };
    return {
      reviews: state.reviews,
      created: state.created,
      updated: state.updated,
      listFiles: async () => [],
      createReview: async (request) => {
        state.reviews.push(request);
        if (request.comments.length > 0) {
          const error = new Error('Unprocessable Entity') as Error & { status?: number };
          error.status = 422;
          throw error;
        }
        return { htmlUrl: 'https://github.com/yakewv/example/pull/8#pullrequestreview-1' };
      },
      listIssueComments: async () => [
        { id: 4, body: 'human comment' },
        { id: 9, body: `${REVIEW_MARKER}\nold` },
      ],
      createIssueComment: async (_target, body) => {
        state.created.push(body);
        return { htmlUrl: 'https://github.com/yakewv/example/pull/8#issuecomment-2' };
      },
      updateIssueComment: async (_target, commentId, body) => {
        state.updated.push(`${commentId}:${body}`);
        return { htmlUrl: 'https://github.com/yakewv/example/pull/8#issuecomment-9' };
      },
      ...overrides,
    };
  }

  it('falls back to a summary review when inline comments are rejected', async () => {
    const github = client();
    const result = await publishFindings(github, reviewInput());
    expect(result).toEqual({
      delivery: 'review',
      url: 'https://github.com/yakewv/example/pull/8#pullrequestreview-1',
      inlineCount: 0,
    });
    expect(github.reviews).toHaveLength(2);
    expect(github.created).toHaveLength(0);
  });

  it('updates an existing summary comment in comment delivery', async () => {
    const github = client();
    const result = await publishFindings(github, reviewInput({ delivery: 'comment' }));
    expect(result.delivery).toBe('comment');
    expect(result.url).toContain('issuecomment-9');
    expect(github.updated[0]).toContain(REVIEW_MARKER);
    expect(github.created).toHaveLength(0);
    expect(github.reviews).toHaveLength(0);
  });

  it('does not turn an authorization failure into a comment', async () => {
    const github = client({
      createReview: async () => {
        const error = new Error('Resource not accessible by integration') as Error & { status?: number };
        error.status = 403;
        throw error;
      },
    });
    await expect(publishFindings(github, reviewInput())).rejects.toThrow(/pull-requests: write/);
  });
});
