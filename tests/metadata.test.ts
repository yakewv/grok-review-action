import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { DEFAULT_IGNORE_PATTERNS, parseIgnorePatterns } from '../src/paths.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function readYaml(path: string): Record<string, unknown> {
  return parse(readFileSync(join(root, path), 'utf8')) as Record<string, unknown>;
}

describe('action.yml', () => {
  const action = readYaml('action.yml');
  const inputs = action.inputs as Record<string, { description?: string; default?: string }>;
  const outputs = action.outputs as Record<string, { description?: string }>;
  const runs = action.runs as { using?: string; main?: string };

  it('is a Node 24 JavaScript action with the documented defaults', () => {
    expect(action.name).toBe('Grok Review');
    expect(action.author).toBe('yakewv');
    expect(typeof action.description).toBe('string');
    expect(runs).toEqual({ using: 'node24', main: 'dist/index.js' });
    expect(inputs.model?.default).toBe('grok-4.7');
    expect(inputs['fail-on-critical']?.default).toBe('false');
    expect(inputs.focus?.default).toBe('all');
    expect(inputs['min-severity']?.default).toBe('suggestion');
    expect(inputs.delivery?.default).toBe('review');
    expect(inputs['reasoning-effort']?.default).toBe('medium');
    expect(inputs['api-base-url']?.default).toBe('https://api.x.ai');
    expect(parseIgnorePatterns(String(inputs['ignore-paths']?.default))).toEqual(DEFAULT_IGNORE_PATTERNS);
  });

  it('declares the outputs the action sets', () => {
    for (const name of ['findings-count', 'critical-count', 'summary', 'review-url', 'delivery', 'model']) {
      expect(outputs[name]?.description, name).toBeTruthy();
    }
  });
});

describe('workflows', () => {
  it('ships a copy-paste example that uses the action, the secret, and pull request write', () => {
    const source = readFileSync(join(root, 'examples/grok-review.yml'), 'utf8');
    const workflow = parse(source) as Record<string, unknown>;
    expect(workflow.on ?? workflow.true).toBeTruthy();
    expect(source).toContain('pull_request:');
    expect(source).toContain('contents: read');
    expect(source).toContain('pull-requests: write');
    expect(source).toContain('secrets.XAI_API_KEY');
    expect(source).toContain('github.token');
    expect(source).toContain('yakewv/grok-review-action@v1');
    expect(source).toContain('fail-on-critical: false');
    expect(source).not.toMatch(/xai-[A-Za-z0-9]{20,}/);
  });

  it('runs this repository copy against the local action', () => {
    const source = readFileSync(join(root, '.github/workflows/grok-review.yml'), 'utf8');
    expect(source).toContain('uses: ./');
    expect(source).toContain('actions/checkout@v6');
    expect(source).toContain('pull-requests: write');
    expect(source).toContain('secrets.XAI_API_KEY');
    expect(source).toContain('fail-on-critical: false');
  });
});
