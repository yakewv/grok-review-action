import { prepareDiff } from './diff.js';
import { extractOutputText } from './grok.js';
import { buildPrompt } from './prompt.js';
import { parseReviewJson, renderReviewBody, selectFindings } from './review.js';
import { buildResponsesRequest } from './request.js';
import { collapseWhitespace } from './text.js';
import type {
  PreparedDiff,
  PublishInput,
  PublishResult,
  PullRequestContext,
  RemoteFile,
  ReviewConfig,
} from './types.js';

export interface ActionIO {
  info(message: string): void;
  warning(message: string): void;
  debug(message: string): void;
  setOutput(name: string, value: string): void;
  setFailed(message: string): void;
  annotate(level: 'error' | 'warning', message: string, file?: string, line?: number): void;
  writeSummary(markdown: string): Promise<void>;
}

export interface ReviewDependencies {
  config: ReviewConfig;
  context: PullRequestContext;
  io: ActionIO;
  listFiles(): Promise<RemoteFile[]>;
  createResponse(request: ReturnType<typeof buildResponsesRequest>): Promise<unknown>;
  publish(input: PublishInput): Promise<PublishResult>;
}

export async function executeReview(deps: ReviewDependencies): Promise<void> {
  const { config, context, io } = deps;
  io.info(
    `Reviewing ${context.owner}/${context.repo}#${context.number} with ${config.model} (focus ${config.focus}, min severity ${config.minSeverity}).`,
  );

  const files = await deps.listFiles();
  const prepared = prepareDiff(files, config.ignorePaths);
  io.info(
    `Sending ${prepared.included.length} file(s) to Grok. Not sending ${prepared.skipped.length}. Local findings: ${prepared.localFindings.length}.`,
  );
  io.debug(`Included files: ${prepared.included.map((file) => file.filename).slice(0, 20).join(', ')}`);

  const modelReview = await reviewWithModel(deps, prepared);
  const findings = [...prepared.localFindings, ...modelReview.findings];
  const selected = selectFindings(findings, config.minSeverity, prepared.included);
  const body = renderReviewBody({
    model: config.model,
    focus: config.focus,
    minSeverity: config.minSeverity,
    summary: modelReview.summary,
    findings: selected.all,
    prepared,
    droppedInline: selected.droppedInline,
  });

  const published = await deps.publish({
    delivery: config.delivery,
    body,
    commitId: context.headSha,
    comments: config.delivery === 'review' ? selected.inline : [],
  });

  io.setOutput('findings-count', String(selected.all.length));
  io.setOutput('critical-count', String(selected.criticalCount));
  io.setOutput('summary', collapseWhitespace(modelReview.summary).slice(0, 500));
  io.setOutput('review-url', published.url);
  io.setOutput('delivery', published.delivery);
  io.setOutput('model', config.model);

  for (const finding of selected.all) {
    const message = `${finding.severity}: ${finding.title}`;
    if (finding.severity === 'critical') {
      io.annotate('error', message, finding.path || undefined, finding.line ?? undefined);
    } else if (finding.severity === 'warning') {
      io.annotate('warning', message, finding.path || undefined, finding.line ?? undefined);
    } else {
      io.info(`${message}${finding.path ? ` (${finding.path})` : ''}`);
    }
  }

  await io.writeSummary(body);

  if (config.failOnCritical && selected.criticalCount > 0) {
    io.setFailed(
      `Grok review found ${selected.criticalCount} critical finding(s). The review was posted. Set fail-on-critical to false to keep this job green.`,
    );
    return;
  }

  io.info(
    selected.all.length === 0
      ? `Grok review finished with no findings. Posted as ${published.delivery}.`
      : `Grok review posted ${selected.all.length} finding(s) (${selected.criticalCount} critical) as ${published.delivery}.`,
  );
}

async function reviewWithModel(
  deps: ReviewDependencies,
  prepared: PreparedDiff,
): Promise<{ summary: string; findings: ReturnType<typeof parseReviewJson>['findings'] }> {
  if (prepared.included.length === 0) {
    deps.io.info('No reviewable diff remains after ignore rules, size limits, and secret checks. Skipping the xAI API.');
    return {
      summary:
        prepared.localFindings.length > 0
          ? 'No application diff was sent to the model. See the withheld-file findings below.'
          : 'No reviewable text changes were left after ignore rules and size limits.',
      findings: [],
    };
  }

  const prompt = buildPrompt(deps.context, deps.config, prepared);
  deps.io.debug(`Prompt length ${prompt.length} characters.`);
  const request = buildResponsesRequest(deps.config.model, deps.config.reasoningEffort, prompt);
  const response = await deps.createResponse(request);
  const text = extractOutputText(response);
  return parseReviewJson(text);
}
