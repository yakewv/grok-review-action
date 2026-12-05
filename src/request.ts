import { LIMITS } from './limits.js';
import { REVIEW_SCHEMA, SYSTEM_INSTRUCTIONS } from './schema.js';
import type { ReasoningEffort } from './types.js';

export interface ResponsesRequest {
  model: string;
  instructions: string;
  input: Array<{ role: 'user'; content: string }>;
  temperature: number;
  max_output_tokens: number;
  store: false;
  stream: false;
  reasoning: { effort: ReasoningEffort };
  search_parameters: { mode: 'off'; return_citations: false };
  text: {
    format: {
      type: 'json_schema';
      name: string;
      strict: true;
      description: string;
      schema: typeof REVIEW_SCHEMA;
    };
  };
}

export function buildResponsesRequest(
  model: string,
  reasoningEffort: ReasoningEffort,
  prompt: string,
): ResponsesRequest {
  return {
    model,
    instructions: SYSTEM_INSTRUCTIONS,
    input: [{ role: 'user', content: prompt }],
    temperature: 0.2,
    max_output_tokens: LIMITS.maxOutputTokens,
    store: false,
    stream: false,
    reasoning: { effort: reasoningEffort },
    search_parameters: { mode: 'off', return_citations: false },
    text: {
      format: {
        type: 'json_schema',
        name: 'pull_request_review',
        strict: true,
        description: 'Pull request review findings grounded in the diff.',
        schema: REVIEW_SCHEMA,
      },
    },
  };
}
