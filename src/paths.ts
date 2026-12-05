import { minimatch } from 'minimatch';

/**
 * Used when a workflow omits `ignore-paths`. Overriding the input replaces this
 * list. Credential-shaped paths are still withheld by the safety rail in secrets.ts.
 */
export const DEFAULT_IGNORE_PATTERNS = [
  '**/*.lock',
  '**/package-lock.json',
  '**/pnpm-lock.yaml',
  '**/yarn.lock',
  '**/Cargo.lock',
  '**/*.min.js',
  '**/*.min.css',
  '**/*.map',
  '**/dist/**',
  '**/build/**',
  '**/vendor/**',
  '**/node_modules/**',
];

const MATCH_OPTIONS = { dot: true } as const;

export function parseIgnorePatterns(value: string): string[] {
  return value
    .split(/[\n,]/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && !part.startsWith('#'));
}

export function normalizeRepoPath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

export function isIgnored(filePath: string, patterns: readonly string[]): boolean {
  const normalized = normalizeRepoPath(filePath);
  const base = normalized.split('/').pop() ?? normalized;
  return patterns.some((pattern) => matchesPattern(normalized, base, pattern));
}

function matchesPattern(filePath: string, base: string, pattern: string): boolean {
  const normalized = normalizeRepoPath(pattern);
  if (!normalized || normalized.startsWith('#')) return false;
  if (minimatch(filePath, normalized, MATCH_OPTIONS)) return true;
  if (normalized.endsWith('/')) {
    return minimatch(filePath, `${normalized}**`, MATCH_OPTIONS);
  }
  if (!normalized.includes('/')) {
    return (
      minimatch(base, normalized, MATCH_OPTIONS) ||
      minimatch(filePath, `**/${normalized}`, MATCH_OPTIONS)
    );
  }
  return false;
}
