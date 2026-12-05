import { commentableLines } from './diff.js';
import { LIMITS } from './limits.js';
import { normalizeRepoPath } from './paths.js';
import { formatSkipped } from './prompt.js';
import { clampText } from './text.js';
import {
  SEVERITIES,
  SEVERITY_RANK,
  type Finding,
  type IncludedFile,
  type InlineComment,
  type PreparedDiff,
  type Severity,
} from './types.js';

export const REVIEW_MARKER = '<!-- grok-review-action -->';

export interface ParsedReview {
  summary: string;
  findings: Finding[];
}

export interface SelectedFindings {
  all: Finding[];
  inline: InlineComment[];
  criticalCount: number;
  droppedInline: number;
}

export function parseReviewJson(text: string): ParsedReview {
  const jsonText = extractJsonObject(text);
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error(
      `Grok returned text that is not valid JSON. Starts with: ${JSON.stringify(text.slice(0, 180))}`,
    );
  }
  if (!isRecord(parsed)) {
    throw new Error('Grok returned JSON that is not an object.');
  }
  const summary = typeof parsed.summary === 'string' ? parsed.summary.trim() : '';
  const rawFindings = Array.isArray(parsed.findings) ? parsed.findings : [];
  const findings: Finding[] = [];
  for (const item of rawFindings) {
    const finding = normalizeFinding(item);
    if (finding) findings.push(finding);
  }
  return {
    summary: clampText(summary, LIMITS.maxSummaryChars) || 'Grok did not include a summary.',
    findings: findings.slice(0, LIMITS.maxFindings),
  };
}

export function selectFindings(
  findings: readonly Finding[],
  minSeverity: Severity,
  files: readonly IncludedFile[],
): SelectedFindings {
  const threshold = SEVERITY_RANK[minSeverity];
  const ranked = findings
    .filter((finding) => SEVERITY_RANK[finding.severity] >= threshold)
    .slice()
    .sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || a.path.localeCompare(b.path));

  const inline: InlineComment[] = [];
  const usedLines = new Set<string>();
  let droppedInline = 0;

  for (const finding of ranked) {
    const comment = toInlineComment(finding, files);
    if (!comment) continue;
    const key = `${comment.path}:${comment.side}:${comment.line}`;
    if (usedLines.has(key) || inline.length >= LIMITS.maxInlineComments) {
      droppedInline += 1;
      continue;
    }
    usedLines.add(key);
    inline.push(comment);
  }

  return {
    all: ranked,
    inline,
    criticalCount: ranked.filter((finding) => finding.severity === 'critical').length,
    droppedInline,
  };
}

export function renderReviewBody(input: {
  model: string;
  focus: string;
  minSeverity: Severity;
  summary: string;
  findings: readonly Finding[];
  prepared: PreparedDiff;
  droppedInline: number;
}): string {
  const counts = countSeverities(input.findings);
  const countLabel =
    input.findings.length === 0
      ? `No findings at or above \`${input.minSeverity}\`.`
      : `${input.findings.length} finding${input.findings.length === 1 ? '' : 's'} (${formatCounts(counts)}).`;

  const findingSections =
    input.findings.length === 0
      ? ''
      : ['### Findings', ...input.findings.map(renderFinding)].join('\n\n');

  const inlineNote =
    input.droppedInline > 0
      ? `\n\n${input.droppedInline} finding${input.droppedInline === 1 ? '' : 's'} are listed here without an inline comment, because the line is outside the diff or the inline comment cap was reached.`
      : '';

  const body = [
    REVIEW_MARKER,
    '## Grok review',
    `**model** \`${input.model}\` · **focus** \`${input.focus}\` · ${countLabel}`,
    input.summary,
    findingSections,
    '### Coverage',
    `Reviewed ${input.prepared.included.length} file${input.prepared.included.length === 1 ? '' : 's'}.`,
    'Not sent:',
    formatSkipped(input.prepared.skipped),
    'This review is advisory and posts comments only. Inline comments are attached only when the line is part of the diff.',
  ]
    .filter((part) => part !== '')
    .join('\n\n');

  return clampText(`${body}${inlineNote}`, LIMITS.maxReviewChars);
}

function renderFinding(finding: Finding): string {
  const location = finding.path
    ? `\`${finding.line ? `${finding.path}:${finding.line}` : finding.path}\``
    : 'general';
  const side = finding.side ? ` (${finding.side === 'RIGHT' ? 'new' : 'old'} file)` : '';
  return `#### ${finding.severity} · ${location}${side}\n\n**${finding.title}**\n\n${finding.body}`;
}

function formatCounts(counts: Record<Severity, number>): string {
  return SEVERITIES.filter((severity) => counts[severity] > 0)
    .map((severity) => `${counts[severity]} ${severity}`)
    .join(', ');
}

function countSeverities(findings: readonly Finding[]): Record<Severity, number> {
  const counts: Record<Severity, number> = { info: 0, suggestion: 0, warning: 0, critical: 0 };
  for (const finding of findings) counts[finding.severity] += 1;
  return counts;
}

function toInlineComment(finding: Finding, files: readonly IncludedFile[]): InlineComment | null {
  const file = resolveFile(finding.path, files);
  if (!file || finding.line == null || finding.line <= 0) return null;
  const lines = commentableLines(file.patch);
  const side = resolveSide(finding.side, finding.line, lines);
  if (!side) return null;
  const quotedPath = finding.path && finding.path !== file.filename ? `\`${finding.path}\`` : '';
  const prefix = quotedPath ? `Reported path ${quotedPath}. ` : '';
  return {
    path: file.filename,
    line: finding.line,
    side,
    body: clampText(`**${finding.severity}** · ${finding.title}\n\n${prefix}${finding.body}`, 3_500),
  };
}

function resolveSide(
  side: Finding['side'],
  line: number,
  lines: { right: Set<number>; left: Set<number> },
): 'LEFT' | 'RIGHT' | null {
  if (side === 'LEFT' && lines.left.has(line)) return 'LEFT';
  if (side === 'RIGHT' && lines.right.has(line)) return 'RIGHT';
  if (side == null && lines.right.has(line)) return 'RIGHT';
  if (side == null && lines.left.has(line)) return 'LEFT';
  if (side === 'RIGHT' && lines.left.has(line) && !lines.right.has(line)) return null;
  return null;
}

function resolveFile(path: string, files: readonly IncludedFile[]): IncludedFile | undefined {
  if (!path.trim()) return undefined;
  const normalized = normalizeRepoPath(path);
  const exact = files.find((file) => file.filename === normalized);
  if (exact) return exact;
  const suffix = files.filter(
    (file) => file.filename.endsWith(`/${normalized}`) || file.filename === normalized,
  );
  return suffix.length === 1 ? suffix[0] : undefined;
}

function normalizeFinding(value: unknown): Finding | null {
  if (!isRecord(value)) return null;
  const severity = typeof value.severity === 'string' ? value.severity.trim().toLowerCase() : '';
  if (!isSeverity(severity)) return null;
  const title = clampText(stringField(value.title) || 'Finding', LIMITS.maxFindingTitleChars);
  const body = clampText(stringField(value.body), LIMITS.maxFindingBodyChars);
  if (!body) return null;
  const path = normalizeRepoPath(stringField(value.path));
  const line = integerField(value.line);
  const side = sideField(value.side);
  return {
    severity,
    title,
    body,
    path,
    line: line != null && line > 0 ? line : null,
    side: line != null && line > 0 ? side : null,
  };
}

function extractJsonObject(text: string): string {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start === -1 || end <= start) {
    throw new Error(
      `Grok returned text that does not contain a JSON object. Starts with: ${JSON.stringify(text.slice(0, 180))}`,
    );
  }
  return trimmed.slice(start, end + 1);
}

function stringField(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function integerField(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value)) return value;
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) return Number(value.trim());
  return null;
}

function sideField(value: unknown): 'LEFT' | 'RIGHT' | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toUpperCase();
  if (normalized === 'LEFT' || normalized === 'RIGHT') return normalized;
  return null;
}

function isSeverity(value: string): value is Severity {
  return (SEVERITIES as readonly string[]).includes(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
