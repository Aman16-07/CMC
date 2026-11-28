import Anthropic from "@anthropic-ai/sdk";

/** Model used for parsing theses and writing explanations. */
export const LLM_MODEL = "claude-opus-5-5";

/**
 * Server-side refusal fallback (beta). If the primary model declines, the API re-runs the
 * same request on a fallback model inside the same call. "default" routes by refusal category.
 */
export const LLM_BETAS = ["server-side-fallback-2026-07-01"];

let client: Anthropic | null = null;

export function llmConfigured(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

export function getAnthropic(): Anthropic {
  if (!client) client = new Anthropic({ maxRetries: 2, timeout: 60_000 });
  return client;
}

export class LlmError extends Error {
  constructor(
    public kind: "not_configured" | "refused" | "invalid_output" | "api_error" | "rate_limited",
    message: string,
  ) {
    super(message);
    this.name = "LlmError";
  }
}

/** Map SDK errors (most specific first) to LlmError. */
export function toLlmError(err: unknown): LlmError {
  if (err instanceof LlmError) return err;
  if (err instanceof Anthropic.RateLimitError) return new LlmError("rate_limited", "Claude API rate limit reached; try again shortly.");
  if (err instanceof Anthropic.AuthenticationError) return new LlmError("not_configured", "ANTHROPIC_API_KEY was rejected.");
  if (err instanceof Anthropic.APIError) return new LlmError("api_error", `Claude API error ${err.status ?? ""}: ${err.message}`);
  return new LlmError("api_error", (err as Error)?.message ?? String(err));
}
