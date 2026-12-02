/**
 * OpenAI provider (Responses API, function tools). Server-only.
 * Conversation state is chained with previous_response_id (responses are stored by OpenAI;
 * only synthetic demo source code and synthetic pricing text are ever sent).
 */
import OpenAI from "openai";
import { LLMError, type LLMProvider, type LLMSession, type LLMSessionOptions, type LLMTurnInput, type LLMTurnResult } from "./provider";

if (typeof window !== "undefined") throw new Error("lib/agent/llm/openai must never be imported in the browser");

function mapError(e: unknown): LLMError {
  if (e instanceof LLMError) return e;
  if (e instanceof OpenAI.APIConnectionTimeoutError) return new LLMError("timeout", "OpenAI request timed out");
  if (e instanceof OpenAI.APIConnectionError) return new LLMError("network", `OpenAI connection error: ${e.message}`);
  if (e instanceof OpenAI.APIError) {
    const s = e.status;
    const msg = `OpenAI ${s ?? ""}: ${e.message}`;
    if (s === 401 || s === 403) return new LLMError("auth", msg, s);
    if (s === 404) return new LLMError("model_unavailable", msg, s);
    if (s === 429) return new LLMError("rate_limited", msg, s);
    if (s === 400 || s === 422) return new LLMError("bad_request", msg, s);
    return new LLMError("server", msg, s);
  }
  return new LLMError("network", e instanceof Error ? e.message : String(e));
}

export function createOpenAIProvider(model: string, apiKey: string): LLMProvider {
  const client = new OpenAI({ apiKey, maxRetries: 2 });
  return {
    name: "openai",
    model,
    createSession(options: LLMSessionOptions): LLMSession {
      let previousResponseId: string | undefined;
      const tools = options.tools.map((t) => ({
        type: "function" as const,
        name: t.name,
        description: t.description,
        parameters: t.parameters,
        strict: false,
      }));
      return {
        provider: "openai",
        model,
        async send(input: LLMTurnInput): Promise<LLMTurnResult> {
          const items: OpenAI.Responses.ResponseInputItem[] = [];
          if (input.userText) items.push({ role: "user", content: input.userText });
          for (const o of input.toolOutputs ?? []) items.push({ type: "function_call_output", call_id: o.callId, output: o.output });
          if (items.length === 0) throw new LLMError("bad_request", "empty turn");
          let res: OpenAI.Responses.Response;
          try {
            res = await client.responses.create(
              {
                model,
                instructions: options.system,
                input: items,
                tools,
                tool_choice: options.toolChoice ?? "auto",
                parallel_tool_calls: true,
                max_output_tokens: options.maxOutputTokens,
                store: true,
                ...(previousResponseId ? { previous_response_id: previousResponseId } : {}),
              },
              { timeout: options.timeoutMs },
            );
          } catch (e) {
            throw mapError(e);
          }
          previousResponseId = res.id;
          const toolCalls = res.output
            .filter((o): o is OpenAI.Responses.ResponseFunctionToolCall => o.type === "function_call")
            .map((o) => ({ callId: o.call_id, name: o.name, arguments: o.arguments }));
          const u = res.usage;
          return {
            responseId: res.id,
            model: res.model,
            text: res.output_text ?? "",
            toolCalls,
            usage: {
              inputTokens: u?.input_tokens ?? 0,
              outputTokens: u?.output_tokens ?? 0,
              reasoningTokens: u?.output_tokens_details?.reasoning_tokens ?? 0,
              cachedInputTokens: u?.input_tokens_details?.cached_tokens ?? 0,
              totalTokens: u?.total_tokens ?? 0,
            },
            status: res.status ?? "unknown",
            ...(res.incomplete_details?.reason ? { incompleteReason: res.incomplete_details.reason } : {}),
          };
        },
      };
    },
  };
}
