import { LIMITS } from './limits.js';
import { isIgnored } from './paths.js';
import { isSensitivePath, patchHasSecret, scanPatchForSecrets } from './secrets.js';
import type { Finding, IncludedFile, PreparedDiff, RemoteFile, SkippedFile } from './types.js';

export interface CommentableLines {
  right: Set<number>;
  left: Set<number>;
}

export function prepareDiff(files: readonly RemoteFile[], ignorePatterns: readonly string[]): PreparedDiff {
  const included: IncludedFile[] = [];
  const skipped: SkippedFile[] = [];
  const localFindings: Finding[] = [];
  let usedChars = 0;

  for (const file of files) {
    const filename = file.filename.replace(/\\/g, '/');
    if (isIgnored(filename, ignorePatterns)) {
      skipped.push({ filename, reason: 'ignored' });
      continue;
    }
    if (isSensitivePath(filename)) {
      skipped.push({ filename, reason: 'sensitive path withheld' });
      localFindings.push(sensitivePathFinding(filename));
      continue;
    }

    const patch = file.patch ?? '';
    if (!patch.trim()) {
      skipped.push({ filename, reason: 'no text diff' });
      continue;
    }

    const scan = scanPatchForSecrets(patch);
    if (patchHasSecret(scan)) {
      skipped.push({ filename, reason: 'possible secret withheld' });
      localFindings.push(secretFinding(filename, scan));
      continue;
    }

    if (included.length >= LIMITS.maxFiles) {
      skipped.push({ filename, reason: 'file limit' });
      continue;
    }

    const room = LIMITS.maxPromptChars - usedChars;
    if (room < 500) {
      skipped.push({ filename, reason: 'diff budget' });
      continue;
    }

    const truncatedPatch = truncatePatch(patch, Math.min(LIMITS.maxPatchChars, room));
    usedChars += truncatedPatch.text.length;
    included.push({
      filename,
      status: file.status,
      ...(file.previousFilename ? { previousFilename: file.previousFilename } : {}),
      patch: truncatedPatch.text,
      truncated: truncatedPatch.truncated,
      additions: file.additions,
      deletions: file.deletions,
    });
  }

  return { included, skipped, localFindings };
}

export function commentableLines(patch: string): CommentableLines {
  const right = new Set<number>();
  const left = new Set<number>();
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;

  for (const line of patch.split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk?.[1] && hunk[2]) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      inHunk = true;
      continue;
    }
    if (!inHunk || line.startsWith('\\')) continue;
    if (line.startsWith('+')) {
      right.add(newLine);
      newLine += 1;
      continue;
    }
    if (line.startsWith('-')) {
      left.add(oldLine);
      oldLine += 1;
      continue;
    }
    if (line.startsWith(' ')) {
      right.add(newLine);
      left.add(oldLine);
      oldLine += 1;
      newLine += 1;
    }
  }

  return { right, left };
}

function truncatePatch(patch: string, maxChars: number): { text: string; truncated: boolean } {
  if (patch.length <= maxChars) return { text: patch, truncated: false };
  const slice = patch.slice(0, maxChars);
  const lastNewline = slice.lastIndexOf('\n');
  const text = (lastNewline > 0 ? slice.slice(0, lastNewline) : slice).trimEnd();
  return { text, truncated: true };
}

function sensitivePathFinding(filename: string): Finding {
  return {
    severity: 'critical',
    title: 'Sensitive file withheld from the model',
    body: `\`${filename}\` matches a credential filename (environment file or private key) and was not sent to the xAI API. Remove it from the pull request if it contains a real secret, and keep it out of git.`,
    path: filename,
    line: null,
    side: null,
  };
}

function secretFinding(filename: string, scan: { added: boolean }): Finding {
  const introduced = scan.added;
  return {
    severity: introduced ? 'critical' : 'warning',
    title: introduced ? 'Possible credential added in the diff' : 'Possible credential in the diff',
    body: introduced
      ? `\`${filename}\` was withheld from the model because an added line looks like a private key or access token. The matching text is not copied here. Rotate the credential if it is real and remove it from the commit.`
      : `\`${filename}\` was withheld from the model because the diff contains a private-key or token pattern on a deleted or context line. The matching text is not copied here. If this pull request removes a real secret, rotate it anyway because it remains in git history.`,
    path: filename,
    line: null,
    side: null,
  };
}
