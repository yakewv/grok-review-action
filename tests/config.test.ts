import { describe, expect, it } from 'vitest';
import { ConfigError, parseConfig, requireApiKey, requireGitHubToken, responsesUrl } from '../src/config.js';
import type { RawInputs } from '../src/config.js';

function inputs(overrides: Partial<RawInputs> = {}): RawInputs {
  return {
    model: 'grok-4.7',
    focus: 'all',
    minSeverity: 'suggestion',
    ignorePaths: '**/*.lock\n# comment\ndist/**',
    failOnCritical: 'false',
    delivery: 'review',
    reasoningEffort: 'medium',
    apiBaseUrl: 'https://api.x.ai',
    timeoutSeconds: '180',
    ...overrides,
  };
}

describe('parseConfig', () => {
  it('accepts the documented defaults', () => {
    const config = parseConfig(inputs());
    expect(config).toMatchObject({
      model: 'grok-4.7',
      focus: 'all',
      minSeverity: 'suggestion',
      failOnCritical: false,
      delivery: 'review',
      reasoningEffort: 'medium',
      apiBaseUrl: 'https://api.x.ai',
      timeoutSeconds: 180,
    });
    expect(config.ignorePaths).toEqual(['**/*.lock', 'dist/**']);
  });

  it('parses booleans and comma-separated ignore paths', () => {
    const config = parseConfig(
      inputs({ failOnCritical: 'TRUE', ignorePaths: ' **/*.map , vendor/** ' }),
    );
    expect(config.failOnCritical).toBe(true);
    expect(config.ignorePaths).toEqual(['**/*.map', 'vendor/**']);
  });

  it('rejects unknown focus, severity, and delivery values', () => {
    expect(() => parseConfig(inputs({ focus: 'spelling' }))).toThrow(ConfigError);
    expect(() => parseConfig(inputs({ minSeverity: 'blocker' }))).toThrow(/min-severity/);
    expect(() => parseConfig(inputs({ delivery: 'approve' }))).toThrow(/delivery/);
    expect(() => parseConfig(inputs({ reasoningEffort: 'max' }))).toThrow(/reasoning-effort/);
  });

  it('rejects model IDs that are not tokens', () => {
    expect(() => parseConfig(inputs({ model: 'grok 4' }))).toThrow(/model/);
    expect(() => parseConfig(inputs({ model: '' }))).toThrow(/model/);
  });

  it('rejects timeouts outside 30-300 seconds', () => {
    expect(() => parseConfig(inputs({ timeoutSeconds: '10' }))).toThrow(/timeout-seconds/);
    expect(() => parseConfig(inputs({ timeoutSeconds: '900' }))).toThrow(/timeout-seconds/);
    expect(parseConfig(inputs({ timeoutSeconds: '' })).timeoutSeconds).toBe(180);
  });
});

describe('responsesUrl', () => {
  it('builds POST /v1/responses on the official origin', () => {
    expect(responsesUrl('https://api.x.ai')).toBe('https://api.x.ai/v1/responses');
    expect(responsesUrl('https://api.x.ai/')).toBe('https://api.x.ai/v1/responses');
    expect(responsesUrl('https://api.x.ai/v1')).toBe('https://api.x.ai/v1/responses');
    expect(responsesUrl('https://us.api.x.ai/v1/responses')).toBe('https://us.api.x.ai/v1/responses');
  });

  it('refuses insecure URLs and embedded credentials', () => {
    expect(() => responsesUrl('http://api.x.ai')).toThrow(/https/);
    expect(() => responsesUrl('https://user:secret@api.x.ai')).toThrow(/credentials/);
    expect(() => responsesUrl('not a url')).toThrow(/valid URL/);
  });
});

describe('secrets required at runtime', () => {
  it('names XAI_API_KEY without echoing a key', () => {
    expect(() => requireApiKey('  ')).toThrow(/XAI_API_KEY/);
    expect(requireApiKey('xai-test-key-value')).toBe('xai-test-key-value');
  });

  it('prefers the github-token input and otherwise uses the environment', () => {
    expect(requireGitHubToken('input-token', 'env-token')).toBe('input-token');
    expect(requireGitHubToken('   ', 'env-token')).toBe('env-token');
    expect(() => requireGitHubToken('', '')).toThrow(/pull-requests: write/);
  });
});
