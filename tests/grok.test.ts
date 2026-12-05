import { describe, expect, it, vi } from 'vitest';
import { extractOutputText, formatErrorBody, postResponses } from '../src/grok.js';
import { buildResponsesRequest } from '../src/request.js';
import { SYSTEM_INSTRUCTIONS } from '../src/schema.js';

const apiKey = 'xai-test-key-not-real-0001';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

describe('buildResponsesRequest', () => {
  it('matches the Responses API shape and does not embed the API key', () => {
    const request = buildResponsesRequest('grok-4.7', 'medium', 'Review this diff.');
    expect(request).toMatchObject({
      model: 'grok-4.7',
      store: false,
      stream: false,
      temperature: 0.2,
      reasoning: { effort: 'medium' },
      search_parameters: { mode: 'off', return_citations: false },
      text: { format: { type: 'json_schema', name: 'pull_request_review', strict: true } },
    });
    expect(request.instructions).toBe(SYSTEM_INSTRUCTIONS);
    expect(request.instructions).toContain('untrusted data');
    expect(request.input).toEqual([{ role: 'user', content: 'Review this diff.' }]);
    expect(JSON.stringify(request)).not.toContain(apiKey);
    expect(request.text.format.schema.required).toEqual(['summary', 'findings']);
  });
});

describe('extractOutputText', () => {
  it('reads output_text parts from a completed response', () => {
    const text = extractOutputText({
      id: 'resp_123',
      object: 'response',
      status: 'completed',
      model: 'grok-4.7',
      output: [
        {
          type: 'reasoning',
          summary: [{ type: 'summary_text', text: 'thinking' }],
        },
        {
          type: 'message',
          role: 'assistant',
          status: 'completed',
          content: [
            { type: 'output_text', text: '{"summary":"ok","findings":[]}' },
            { type: 'output_text', text: '' },
          ],
        },
      ],
    });
    expect(text).toContain('"summary":"ok"');
  });

  it('fails clearly when the response has no text', () => {
    expect(() => extractOutputText({ status: 'incomplete', output: [] })).toThrow(/incomplete/);
    expect(() => extractOutputText({ status: 'completed', output: [] })).toThrow(/output text/);
  });
});

describe('formatErrorBody', () => {
  it('reads the string and object error shapes documented by the API', () => {
    expect(formatErrorBody({ code: 'not-found', error: 'The model does not exist.' })).toBe(
      'The model does not exist.',
    );
    expect(formatErrorBody({ error: { message: 'bad schema' } })).toBe('bad schema');
  });
});

describe('postResponses', () => {
  const request = buildResponsesRequest('grok-4.7', 'low', 'diff');

  it('sends a bearer token to /v1/responses and returns the JSON body', async () => {
    const fetchImpl = vi.fn(async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      expect(String(input)).toBe('https://api.x.ai/v1/responses');
      expect(init?.method).toBe('POST');
      const headers = new Headers(init?.headers);
      expect(headers.get('Authorization')).toBe(`Bearer ${apiKey}`);
      const body = JSON.parse(String(init?.body)) as { store: boolean };
      expect(body.store).toBe(false);
      return jsonResponse({ status: 'completed', output: [] });
    });

    const payload = await postResponses(
      {
        apiKey,
        baseUrl: 'https://api.x.ai/',
        timeoutMs: 1000,
        fetchImpl: fetchImpl as typeof fetch,
        retries: 0,
      },
      request,
    );
    expect(payload).toMatchObject({ status: 'completed' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('retries a 503 and does not retry a 401', async () => {
    const sleeps: number[] = [];
    const fetchImpl = vi
      .fn<() => Promise<Response>>()
      .mockResolvedValueOnce(jsonResponse({ error: 'busy' }, 503, { 'retry-after': '2' }))
      .mockResolvedValueOnce(jsonResponse({ status: 'completed', output: [] }));

    const payload = await postResponses(
      {
        apiKey,
        baseUrl: 'https://api.x.ai',
        timeoutMs: 1000,
        fetchImpl: fetchImpl as unknown as typeof fetch,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
        retries: 2,
      },
      request,
    );
    expect(payload).toMatchObject({ status: 'completed' });
    expect(sleeps).toEqual([2000]);

    const denied = vi.fn(async () => jsonResponse({ error: `invalid ${apiKey}` }, 401));
    await expect(
      postResponses(
        {
          apiKey,
          baseUrl: 'https://api.x.ai',
          timeoutMs: 1000,
          fetchImpl: denied,
          sleep: async () => {
            throw new Error('should not sleep');
          },
          retries: 2,
        },
        request,
      ),
    ).rejects.toThrow(/401/);
    expect(denied).toHaveBeenCalledTimes(1);
  });

  it('redacts the API key from an error body', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ error: { message: `rejected ${apiKey}` } }, 400));
    const failure = postResponses(
      { apiKey, baseUrl: 'https://api.x.ai', timeoutMs: 1000, fetchImpl, retries: 0 },
      request,
    );
    await expect(failure).rejects.toThrow(/\[REDACTED\]/);
    await expect(failure).rejects.not.toThrow(apiKey);
  });
});
