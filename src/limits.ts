/** Bounds that keep a review inside model context, GitHub body limits, and a predictable API bill. */
export const LIMITS = {
  maxFiles: 50,
  maxPatchChars: 16_000,
  maxPromptChars: 120_000,
  maxPullRequestBodyChars: 3_000,
  maxFindingTitleChars: 200,
  maxFindingBodyChars: 2_000,
  maxSummaryChars: 4_000,
  maxFindings: 40,
  maxInlineComments: 15,
  maxReviewChars: 60_000,
  maxOutputTokens: 8_192,
  maxSkippedListed: 40,
  minTimeoutSeconds: 30,
  maxTimeoutSeconds: 300,
  defaultTimeoutSeconds: 180,
} as const;
