import { responsesUrl } from './config.js';
import { redactSecrets } from './redact.js';
import type { ResponsesRequest } from './request.js';

const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);

export class GrokApiError extends Error {
  readonly status: number | undefined;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'GrokApiError';
    this.status = status;
  }
}

export interface GrokClientOptions {
  apiKey: string;
  baseUrl: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  retries?: number;
}

export function createGrokClient(options: GrokClientOptions): {
  createResponse(request: ResponsesRequest): Promise<unknown>;
} {
  return {
    createResponse(request) {
      return postResponses(options, request);
    },
  };
}

export function extractOutputText(payload: unknown): string {
  if (!isRecord(payload)) {
    throw new Error('xAI response was not a JSON object.');
  }
  const status = typeof payload.status === 'string' ? payload.status : '';
  const chunks: string[] = [];
  if (Array.isArray(payload.output)) {
    for (const item of payload.output) {
      if (!isRecord(item) || !Array.isArray(item.content)) continue;
      for (const part of item.content) {
        if (!isRecord(part)) continue;
        if (part.type === 'output_text' && typeof part.text === 'string') {
          chunks.push(part.text);
        }
      }
    }
  }
  const text = chunks.join('\n').trim();
  if (text) return text;
  if (status && status !== 'completed') {
    throw new Error(`xAI response status is ${status} and it did not include output text.`);
  }
  const errorMessage = formatErrorBody(payload.error ?? payload);
  throw new Error(`xAI response did not include output text. ${errorMessage}`.trim());
}

export async function postResponses(
  options: GrokClientOptions,
  request: ResponsesRequest,
): Promise<unknown> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  const retries = options.retries ?? 2;
  const url = responsesUrl(options.baseUrl);
  let lastError: Error | undefined;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${options.apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': 'grok-review-action/1.0.0',
        },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(options.timeoutMs),
      });
      const body = await readBody(response);
      if (response.ok) return body;

      const message = redactSecrets(
        `xAI API returned ${response.status} for POST /v1/responses. ${formatErrorBody(body)}`,
        [options.apiKey],
      );
      const apiError = new GrokApiError(message, response.status);
      if (!RETRYABLE.has(response.status) || attempt === retries) throw apiError;
      lastError = apiError;
      await sleep(retryDelayMs(response, attempt));
    } catch (error) {
      if (error instanceof GrokApiError) throw error;
      const message = redactSecrets(
        `xAI API request failed: ${error instanceof Error ? error.message : String(error)}`,
        [options.apiKey],
      );
      const networkError = new GrokApiError(message);
      if (attempt === retries) throw networkError;
      lastError = networkError;
      await sleep(Math.min(1000 * 2 ** attempt, 8_000));
    }
  }

  throw lastError ?? new GrokApiError('xAI API request failed.');
}

export function formatErrorBody(body: unknown): string {
  if (typeof body === 'string') return body.slice(0, 500);
  if (!isRecord(body)) return '';
  if (typeof body.error === 'string') return body.error.slice(0, 500);
  if (isRecord(body.error) && typeof body.error.message === 'string') {
    return body.error.message.slice(0, 500);
  }
  if (typeof body.message === 'string') return body.message.slice(0, 500);
  const code = typeof body.code === 'string' ? `${body.code}: ` : '';
  return code.slice(0, 500);
}

function retryDelayMs(response: Response, attempt: number): number {
  const header = response.headers.get('retry-after');
  const seconds = header ? Number(header) : Number.NaN;
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 10_000);
  return Math.min(1000 * 2 ** attempt, 8_000);
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text.slice(0, 1000);
  }
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
