import { LIMITS } from './limits.js';
import { parseIgnorePatterns } from './paths.js';
import {
  DELIVERIES,
  FOCUSES,
  REASONING_EFFORTS,
  SEVERITIES,
  type ReviewConfig,
} from './types.js';

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export interface RawInputs {
  model: string;
  focus: string;
  minSeverity: string;
  ignorePaths: string;
  failOnCritical: string;
  delivery: string;
  reasoningEffort: string;
  apiBaseUrl: string;
  timeoutSeconds: string;
}

export function parseConfig(inputs: RawInputs): ReviewConfig {
  const timeoutSeconds = parseTimeout(inputs.timeoutSeconds);
  return {
    model: parseModel(inputs.model),
    focus: parseChoice('focus', inputs.focus, FOCUSES),
    minSeverity: parseChoice('min-severity', inputs.minSeverity, SEVERITIES),
    ignorePaths: parseIgnorePatterns(inputs.ignorePaths),
    failOnCritical: parseBoolean('fail-on-critical', inputs.failOnCritical),
    delivery: parseChoice('delivery', inputs.delivery, DELIVERIES),
    reasoningEffort: parseChoice('reasoning-effort', inputs.reasoningEffort, REASONING_EFFORTS),
    apiBaseUrl: parseApiBaseUrl(inputs.apiBaseUrl),
    timeoutSeconds,
  };
}

export function requireApiKey(value: string | undefined): string {
  const key = (value ?? '').trim();
  if (!key) {
    throw new ConfigError(
      'XAI_API_KEY is not set. Add an xAI API key as a repository secret named XAI_API_KEY and pass it to this step with env: XAI_API_KEY: ${{ secrets.XAI_API_KEY }}. Do not put the key in the workflow file.',
    );
  }
  return key;
}

export function requireGitHubToken(input: string, envValue: string | undefined): string {
  const token = input.trim() || (envValue ?? '').trim();
  if (!token) {
    throw new ConfigError(
      'A GitHub token is required. Pass github-token: ${{ github.token }} or leave the input empty to use the GITHUB_TOKEN environment variable. The job needs permissions: pull-requests: write.',
    );
  }
  return token;
}

export function responsesUrl(baseUrl: string): string {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new ConfigError(`api-base-url is not a valid URL: ${baseUrl}`);
  }
  if (url.username || url.password) {
    throw new ConfigError('api-base-url must not include credentials.');
  }
  if (url.protocol !== 'https:') {
    throw new ConfigError('api-base-url must use https.');
  }
  const path = url.pathname.replace(/\/+$/, '');
  if (path.endsWith('/v1/responses')) {
    url.pathname = path;
  } else if (path.endsWith('/v1')) {
    url.pathname = `${path}/responses`;
  } else if (path === '') {
    url.pathname = '/v1/responses';
  } else {
    url.pathname = `${path}/v1/responses`;
  }
  url.search = '';
  url.hash = '';
  return url.toString();
}

function parseModel(value: string): string {
  const model = value.trim();
  if (!model) {
    throw new ConfigError('model must not be empty. The default is grok-4.7.');
  }
  if (model.length > 128 || !/^[A-Za-z0-9._:-]+$/.test(model)) {
    throw new ConfigError(
      `model must be an xAI model ID such as grok-4.7. Received ${JSON.stringify(value)}.`,
    );
  }
  return model;
}

function parseChoice<T extends string>(name: string, value: string, allowed: readonly T[]): T {
  const normalized = value.trim().toLowerCase();
  const match = allowed.find((item) => item === normalized);
  if (!match) {
    throw new ConfigError(
      `${name} must be one of ${allowed.join(', ')}. Received ${JSON.stringify(value)}.`,
    );
  }
  return match;
}

function parseBoolean(name: string, value: string): boolean {
  const normalized = value.trim().toLowerCase();
  if (normalized === 'true' || normalized === 'yes' || normalized === '1') return true;
  if (normalized === '' || normalized === 'false' || normalized === 'no' || normalized === '0') {
    return false;
  }
  throw new ConfigError(`${name} must be true or false. Received ${JSON.stringify(value)}.`);
}

function parseTimeout(value: string): number {
  const trimmed = value.trim();
  if (!trimmed) return LIMITS.defaultTimeoutSeconds;
  if (!/^\d+$/.test(trimmed)) {
    throw new ConfigError(
      `timeout-seconds must be an integer from ${LIMITS.minTimeoutSeconds} to ${LIMITS.maxTimeoutSeconds}.`,
    );
  }
  const seconds = Number(trimmed);
  if (seconds < LIMITS.minTimeoutSeconds || seconds > LIMITS.maxTimeoutSeconds) {
    throw new ConfigError(
      `timeout-seconds must be an integer from ${LIMITS.minTimeoutSeconds} to ${LIMITS.maxTimeoutSeconds}.`,
    );
  }
  return seconds;
}

function parseApiBaseUrl(value: string): string {
  const trimmed = value.trim() || 'https://api.x.ai';
  return responsesUrl(trimmed).replace(/\/v1\/responses$/, '');
}
