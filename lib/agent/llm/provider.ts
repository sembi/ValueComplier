/**
 * Runtime LLM provider interface for ValueCompiler's investigation agent.
 * (Claude Code is the development agent and is not involved at runtime.)
 * There is deliberately no fallback implementation: if the provider fails, the run fails.
 */

export interface LLMToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface LLMToolCall {
  callId: string;
  name: string;
  /** Raw JSON arguments string as produced by the model. */
  arguments: string;
}

export interface LLMUsage {
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  /** Input tokens served from the provider's prompt cache (subset of inputTokens). */
  cachedInputTokens: number;
}

export interface LLMTurnResult {
  responseId: string;
  model: string;
  text: string;
  toolCalls: LLMToolCall[];
  usage: LLMUsage;
  status: string;
  incompleteReason?: string;
}

export interface LLMTurnInput {
  userText?: string;
  toolOutputs?: Array<{ callId: string; output: string }>;
}

export interface LLMSession {
  readonly provider: string;
  readonly model: string;
  send(input: LLMTurnInput): Promise<LLMTurnResult>;
}

export interface LLMSessionOptions {
  system: string;
  tools: LLMToolDefinition[];
  maxOutputTokens: number;
  timeoutMs: number;
  /** Force a tool call on the next turn (by name) or leave to the model. */
  toolChoice?: "auto" | "required";
}

export interface LLMProvider {
  readonly name: string;
  readonly model: string;
  createSession(options: LLMSessionOptions): LLMSession;
}

export type LLMErrorKind =
  | "not_configured"
  | "auth"
  | "model_unavailable"
  | "rate_limited"
  | "timeout"
  | "bad_request"
  | "server"
  | "network";

export class LLMError extends Error {
  constructor(
    readonly kind: LLMErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "LLMError";
  }
}
