import { describe, expect, it } from 'vitest';
import { prepareDiff } from '../src/diff.js';
import { parseReviewJson, renderReviewBody, REVIEW_MARKER, selectFindings } from '../src/review.js';
import type { Finding, RemoteFile } from '../src/types.js';

const patch = ['@@ -1,3 +1,4 @@', ' function add(a, b) {', '-  return a + b;', '+  return a + b + extra;', '+  console.log(a);', ' }'].join(
  '\n',
);

const prepared = prepareDiff(
  [
    {
      filename: 'src/add.ts',
      status: 'modified',
      patch,
      additions: 2,
      deletions: 1,
      changes: 3,
    } satisfies RemoteFile,
  ],
  [],
);

describe('parseReviewJson', () => {
  it('parses a schema-shaped object and a fenced payload', () => {
    const parsed = parseReviewJson(
      `\`\`\`json\n${JSON.stringify({
        summary: 'The helper now logs the operands.',
        findings: [
          {
            severity: 'Warning',
            title: 'Log may leak data',
            body: 'console.log writes the operand.',
            path: './src/add.ts',
            line: '2',
            side: 'right',
          },
          { severity: 'nope', title: 'skip', body: 'no', path: 'src/add.ts', line: 1, side: 'RIGHT' },
        ],
      })}\n\`\`\``,
    );
    expect(parsed.summary).toContain('logs');
    expect(parsed.findings).toHaveLength(1);
    expect(parsed.findings[0]).toMatchObject({
      severity: 'warning',
      path: 'src/add.ts',
      line: 2,
      side: 'RIGHT',
    });
  });

  it('rejects text that is not JSON', () => {
    expect(() => parseReviewJson('looks good to me')).toThrow(/JSON/);
  });
});

describe('selectFindings', () => {
  const findings: Finding[] = [
    {
      severity: 'info',
      title: 'Note',
      body: 'Style only.',
      path: 'src/add.ts',
      line: 1,
      side: 'RIGHT',
    },
    {
      severity: 'critical',
      title: 'Bad add',
      body: 'extra is not defined.',
      path: 'src/add.ts',
      line: 2,
      side: 'RIGHT',
    },
    {
      severity: 'warning',
      title: 'Outside the hunk',
      body: 'This line was not changed.',
      path: 'src/add.ts',
      line: 80,
      side: 'RIGHT',
    },
    {
      severity: 'warning',
      title: 'Missing file',
      body: 'Invented path.',
      path: 'src/missing.ts',
      line: 2,
      side: 'RIGHT',
    },
  ];

  it('filters by severity and keeps inline comments on diff lines only', () => {
    const selected = selectFindings(findings, 'warning', prepared.included);
    expect(selected.all.map((finding) => finding.title)).toEqual([
      'Bad add',
      'Outside the hunk',
      'Missing file',
    ]);
    expect(selected.inline).toEqual([
      expect.objectContaining({ path: 'src/add.ts', line: 2, side: 'RIGHT' }),
    ]);
    expect(selected.criticalCount).toBe(1);
    expect(selected.droppedInline).toBe(0);
  });
});

describe('renderReviewBody', () => {
  it('starts with the marker and lists findings without approving the pull request', () => {
    const body = renderReviewBody({
      model: 'grok-4.7',
      focus: 'bugs',
      minSeverity: 'warning',
      summary: 'One real bug.',
      findings: [
        {
          severity: 'critical',
          title: 'Bad add',
          body: 'extra is not defined.',
          path: 'src/add.ts',
          line: 2,
          side: 'RIGHT',
        },
      ],
      prepared,
      droppedInline: 0,
    });
    expect(body.startsWith(REVIEW_MARKER)).toBe(true);
    expect(body).toContain('grok-4.7');
    expect(body).toContain('1 critical');
    expect(body).toContain('src/add.ts:2');
    expect(body).toContain('advisory');
    expect(body.toLowerCase()).not.toContain('approved');
  });
});
