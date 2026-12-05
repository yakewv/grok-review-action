import { describe, expect, it } from 'vitest';
import { executeReview, type ActionIO } from '../src/run.js';
import { buildResponsesRequest } from '../src/request.js';
import type { PublishInput, PublishResult, PullRequestContext, RemoteFile, ReviewConfig } from '../src/types.js';

const token = `xai-${'notarealkey'.repeat(2)}`;

function config(overrides: Partial<ReviewConfig> = {}): ReviewConfig {
  return {
    model: 'grok-4.7',
    focus: 'all',
    minSeverity: 'suggestion',
    ignorePaths: ['**/*.lock'],
    failOnCritical: false,
    delivery: 'review',
    reasoningEffort: 'medium',
    apiBaseUrl: 'https://api.x.ai',
    timeoutSeconds: 30,
    ...overrides,
  };
}

const context: PullRequestContext = {
  owner: 'yakewv',
  repo: 'example',
  number: 4,
  title: 'Tighten the query',
  body: 'Please review.',
  headSha: 'cafebabe',
  baseRef: 'main',
  headRef: 'tighten',
  htmlUrl: 'https://github.com/yakewv/example/pull/4',
};

function io(): ActionIO & { failed: string[]; outputs: Record<string, string>; summaries: string[] } {
  const state = { failed: [] as string[], outputs: {} as Record<string, string>, summaries: [] as string[] };
  return {
    ...state,
    info: () => undefined,
    warning: () => undefined,
    debug: () => undefined,
    setOutput: (name, value) => {
      state.outputs[name] = value;
    },
    setFailed: (message) => {
      state.failed.push(message);
    },
    annotate: () => undefined,
    writeSummary: async (markdown) => {
      state.summaries.push(markdown);
    },
  };
}

const patch = ['@@ -1,3 +1,4 @@', ' function add(a, b) {', '-  return a + b;', '+  return a + b + extra;', '+  console.log(a);', ' }'].join(
  '\n',
);

function files(): RemoteFile[] {
  return [
    {
      filename: 'src/add.ts',
      status: 'modified',
      patch,
      additions: 2,
      deletions: 1,
      changes: 3,
    },
  ];
}

function modelPayload(body: unknown): unknown {
  return {
    status: 'completed',
    output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(body) }] }],
  };
}

describe('executeReview', () => {
  it('posts a review and stays green when fail-on-critical is false', async () => {
    const logs = io();
    const published: PublishInput[] = [];
    const requests: ReturnType<typeof buildResponsesRequest>[] = [];
    await executeReview({
      config: config(),
      context,
      io: logs,
      listFiles: async () => files(),
      createResponse: async (request) => {
        requests.push(request);
        return modelPayload({
          summary: 'The new expression references an undeclared name.',
          findings: [
            {
              severity: 'critical',
              title: 'extra is not defined',
              body: 'This throws at runtime.',
              path: 'src/add.ts',
              line: 2,
              side: 'RIGHT',
            },
          ],
        });
      },
      publish: async (input) => {
        published.push(input);
        return { delivery: 'review', url: 'https://github.com/yakewv/example/pull/4#pullrequestreview-9', inlineCount: input.comments.length };
      },
    });

    expect(requests[0]?.model).toBe('grok-4.7');
    expect(requests[0]?.store).toBe(false);
    expect(JSON.stringify(requests[0])).not.toContain(token);
    expect(published).toHaveLength(1);
    expect(published[0]?.comments[0]).toMatchObject({ path: 'src/add.ts', line: 2, side: 'RIGHT' });
    expect(published[0]?.commitId).toBe('cafebabe');
    expect(logs.outputs['critical-count']).toBe('1');
    expect(logs.outputs['findings-count']).toBe('1');
    expect(logs.outputs.delivery).toBe('review');
    expect(logs.outputs['review-url']).toContain('pullrequestreview-9');
    expect(logs.failed).toEqual([]);
    expect(logs.summaries[0]).toContain('extra is not defined');
  });

  it('fails the job only after posting when fail-on-critical is true', async () => {
    const logs = io();
    const order: string[] = [];
    await executeReview({
      config: config({ failOnCritical: true }),
      context,
      io: logs,
      listFiles: async () => files(),
      createResponse: async () =>
        modelPayload({
          summary: 'Critical bug.',
          findings: [
            {
              severity: 'critical',
              title: 'extra is not defined',
              body: 'This throws at runtime.',
              path: 'src/add.ts',
              line: 2,
              side: 'RIGHT',
            },
          ],
        }),
      publish: async () => {
        order.push('publish');
        const result: PublishResult = { delivery: 'review', url: 'https://example.test/review', inlineCount: 1 };
        return result;
      },
    });
    order.push(...logs.failed.map(() => 'fail'));
    expect(order).toEqual(['publish', 'fail']);
    expect(logs.failed[0]).toMatch(/1 critical/);
  });

  it('does not call the API when every file is withheld, and keeps the secret out of the comment', async () => {
    const logs = io();
    let called = false;
    let body = '';
    await executeReview({
      config: config({ ignorePaths: [] }),
      context,
      io: logs,
      listFiles: async () => [
        {
          filename: 'src/keys.ts',
          status: 'added',
          additions: 1,
          deletions: 0,
          changes: 1,
          patch: `@@ -0,0 +1 @@\n+export const key = "${token}";`,
        },
      ],
      createResponse: async () => {
        called = true;
        return modelPayload({ summary: 'should not run', findings: [] });
      },
      publish: async (input) => {
        body = input.body;
        return { delivery: 'review', url: 'https://example.test/review', inlineCount: 0 };
      },
    });
    expect(called).toBe(false);
    expect(body).toContain('Possible credential');
    expect(body).not.toContain(token);
    expect(logs.outputs['critical-count']).toBe('1');
    expect(logs.failed).toEqual([]);
  });
});
