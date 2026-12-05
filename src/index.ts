import * as core from '@actions/core';
import * as github from '@actions/github';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseConfig, requireApiKey, requireGitHubToken } from './config.js';
import { createGitHubClient, publishFindings, readPullRequestContext } from './github.js';
import { createGrokClient } from './grok.js';
import { redactSecrets } from './redact.js';
import { executeReview } from './run.js';

async function main(): Promise<void> {
  const apiKeyFromEnv = process.env.XAI_API_KEY ?? '';
  if (apiKeyFromEnv) core.setSecret(apiKeyFromEnv);

  try {
    const config = parseConfig({
      model: core.getInput('model') || 'grok-4.7',
      focus: core.getInput('focus') || 'all',
      minSeverity: core.getInput('min-severity') || 'suggestion',
      ignorePaths: core.getInput('ignore-paths'),
      failOnCritical: core.getInput('fail-on-critical') || 'false',
      delivery: core.getInput('delivery') || 'review',
      reasoningEffort: core.getInput('reasoning-effort') || 'medium',
      apiBaseUrl: core.getInput('api-base-url') || 'https://api.x.ai',
      timeoutSeconds: core.getInput('timeout-seconds') || '180',
    });
    const apiKey = requireApiKey(apiKeyFromEnv);
    core.setSecret(apiKey);
    const token = requireGitHubToken(core.getInput('github-token'), process.env.GITHUB_TOKEN);
    core.setSecret(token);

    const context = readPullRequestContext(github.context.payload, github.context.repo);
    if (!context) {
      throw new Error(
        'This action only runs on pull_request or pull_request_target events, when the payload includes the pull request number and head SHA.',
      );
    }

    const octokit = github.getOctokit(token, { userAgent: 'grok-review-action/1.0.0' });
    const client = createGitHubClient(octokit);
    const grok = createGrokClient({
      apiKey,
      baseUrl: config.apiBaseUrl,
      timeoutMs: config.timeoutSeconds * 1000,
    });
    const target = { owner: context.owner, repo: context.repo, pullNumber: context.number };

    await executeReview({
      config,
      context,
      io: {
        info: (message) => core.info(message),
        warning: (message) => core.warning(message),
        debug: (message) => core.debug(message),
        setOutput: (name, value) => core.setOutput(name, value),
        setFailed: (message) => core.setFailed(message),
        annotate: (level, message, file, line) => {
          const annotationFile = file ? existingWorkspaceFile(file) : undefined;
          const properties = {
            title: 'Grok review',
            ...(annotationFile ? { file: annotationFile } : {}),
            ...(annotationFile && line ? { startLine: line } : {}),
          };
          if (level === 'error') core.error(message, properties);
          else core.warning(message, properties);
        },
        writeSummary: async (markdown) => {
          core.summary.emptyBuffer();
          await core.summary.addRaw(markdown).write();
        },
      },
      listFiles: () => client.listFiles(target),
      createResponse: (request) => grok.createResponse(request),
      publish: (input) => publishFindings(client, { ...target, ...input }),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    core.setFailed(redactSecrets(message, [apiKeyFromEnv]));
  }
}

function existingWorkspaceFile(file: string): string | undefined {
  const workspace = process.env.GITHUB_WORKSPACE;
  if (!workspace) return undefined;
  const relative = file.replace(/\\/g, '/').replace(/^\/+/, '');
  if (relative.includes('..')) return undefined;
  return existsSync(join(workspace, relative)) ? relative : undefined;
}

void main();
