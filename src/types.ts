export const SEVERITIES = ['info', 'suggestion', 'warning', 'critical'] as const;
export type Severity = (typeof SEVERITIES)[number];

export const FOCUSES = ['all', 'security', 'bugs', 'performance', 'style'] as const;
export type Focus = (typeof FOCUSES)[number];

export const DELIVERIES = ['review', 'comment'] as const;
export type Delivery = (typeof DELIVERIES)[number];

export const REASONING_EFFORTS = ['low', 'medium', 'high', 'xhigh'] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

export const SEVERITY_RANK: Record<Severity, number> = {
  info: 0,
  suggestion: 1,
  warning: 2,
  critical: 3,
};

export interface ReviewConfig {
  model: string;
  focus: Focus;
  minSeverity: Severity;
  ignorePaths: string[];
  failOnCritical: boolean;
  delivery: Delivery;
  reasoningEffort: ReasoningEffort;
  apiBaseUrl: string;
  timeoutSeconds: number;
}

export interface Finding {
  severity: Severity;
  title: string;
  body: string;
  path: string;
  line: number | null;
  side: 'LEFT' | 'RIGHT' | null;
}

export interface PullRequestContext {
  owner: string;
  repo: string;
  number: number;
  title: string;
  body: string;
  headSha: string;
  baseRef: string;
  headRef: string;
  htmlUrl: string;
}

export interface RemoteFile {
  filename: string;
  status: string;
  previousFilename?: string;
  patch?: string | null;
  additions: number;
  deletions: number;
  changes: number;
}

export interface IncludedFile {
  filename: string;
  status: string;
  previousFilename?: string;
  patch: string;
  truncated: boolean;
  additions: number;
  deletions: number;
}

export interface SkippedFile {
  filename: string;
  reason: string;
}

export interface PreparedDiff {
  included: IncludedFile[];
  skipped: SkippedFile[];
  localFindings: Finding[];
}

export interface InlineComment {
  path: string;
  line: number;
  side: 'LEFT' | 'RIGHT';
  body: string;
}

export interface PublishInput {
  delivery: Delivery;
  body: string;
  commitId: string;
  comments: InlineComment[];
}

export interface PublishResult {
  delivery: Delivery;
  url: string;
  inlineCount: number;
}
