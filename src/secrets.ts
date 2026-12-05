export interface SecretScan {
  added: boolean;
  removed: boolean;
  context: boolean;
}

const SECRET_LINE = new RegExp(
  [
    '-----BEGIN (?:[A-Z0-9]+ )?PRIVATE KEY-----',
    String.raw`\bghp_[A-Za-z0-9]{20,}\b`,
    String.raw`\bgithub_pat_[A-Za-z0-9_]{20,}\b`,
    String.raw`\bxai-[A-Za-z0-9]{20,}\b`,
    String.raw`\bAKIA[0-9A-Z]{16}\b`,
  ].join('|'),
);

const SENSITIVE_EXTENSIONS = ['.pem', '.p12', '.pfx', '.keystore'];
const EXAMPLE_ENV = new Set(['.env.example', '.env.sample', '.env.template']);

export function isSensitivePath(filePath: string): boolean {
  const base = filePath.replace(/\\/g, '/').split('/').pop() ?? filePath;
  if (base === '.env') return true;
  if (base.startsWith('.env.') && !EXAMPLE_ENV.has(base)) return true;
  if (SENSITIVE_EXTENSIONS.some((extension) => base.endsWith(extension))) return true;
  return /^(?:id_rsa|id_dsa|id_ecdsa|id_ed25519)(?:\..+)?$/.test(base);
}

export function scanPatchForSecrets(patch: string): SecretScan {
  const scan: SecretScan = { added: false, removed: false, context: false };
  for (const line of patch.split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('\\')) continue;
    const kind = line.startsWith('+') ? 'added' : line.startsWith('-') ? 'removed' : 'context';
    const content = kind === 'context' ? line : line.slice(1);
    if (!SECRET_LINE.test(content)) continue;
    scan[kind] = true;
  }
  return scan;
}

export function patchHasSecret(scan: SecretScan): boolean {
  return scan.added || scan.removed || scan.context;
}
