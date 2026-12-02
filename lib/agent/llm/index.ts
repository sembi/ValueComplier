import { createOpenAIProvider } from "./openai";
import { LLMError, type LLMProvider } from "./provider";

/** Default selected by scripts/llm-model-check.ts (see docs/AI_INVESTIGATION.md). Override with OPENAI_MODEL. */
export const DEFAULT_OPENAI_MODEL = "gpt-6.2-sol";

/**
 * Resolves the runtime provider from environment variables (server-side only).
 * LLM_PROVIDER: "openai" (default). Unknown providers or missing credentials are explicit errors.
 */
export function getRuntimeProvider(env: NodeJS.ProcessEnv = process.env): LLMProvider {
  const provider = (env.LLM_PROVIDER ?? "openai").toLowerCase();
  if (provider !== "openai") throw new LLMError("not_configured", `LLM_PROVIDER "${provider}" is not supported (supported: openai)`);
  const key = env.OPENAI_API_KEY;
  if (!key) throw new LLMError("not_configured", "OPENAI_API_KEY is not set");
  return createOpenAIProvider(env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL, key);
}

export * from "./provider";
