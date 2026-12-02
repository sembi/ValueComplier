/**
 * Shared agent tool loop: repository tools + one terminal "submit" tool.
 * Enforces tool/turn/token/time budgets, validates the submission with Zod and with a
 * caller-supplied validator (citations), and allows a bounded number of repair rounds.
 * Every outcome is recorded; nothing is substituted when the provider fails.
 */
import type { z } from "zod";
import type { RepositoryConnector } from "../repository/connector";
import { repositoryToolDefinitions } from "../repository/connector";
import { LLMError, type LLMProvider, type LLMToolDefinition, type LLMTurnResult } from "./llm/provider";
import { toolParameters } from "./schemas";

export interface AgentBudgets {
  maxToolCalls: number;
  maxTurns: number;
  maxTotalTokens: number;
  maxOutputTokensPerTurn: number;
  requestTimeoutMs: number;
  overallTimeoutMs: number;
  maxRepairRounds: number;
}

export function budgetsFromEnv(env: NodeJS.ProcessEnv = process.env): AgentBudgets {
  const n = (k: string, d: number) => {
    const v = Number(env[k]);
    return Number.isFinite(v) && v > 0 ? v : d;
  };
  return {
    maxToolCalls: n("LLM_MAX_TOOL_CALLS", 40),
    maxTurns: n("LLM_MAX_TURNS", 25),
    maxTotalTokens: n("LLM_MAX_TOKENS", 400_000),
    maxOutputTokensPerTurn: n("LLM_MAX_OUTPUT_TOKENS", 16_000),
    requestTimeoutMs: n("LLM_REQUEST_TIMEOUT_MS", 180_000),
    overallTimeoutMs: n("LLM_OVERALL_TIMEOUT_MS", 900_000),
    maxRepairRounds: n("LLM_MAX_REPAIR_ROUNDS", 2),
  };
}

export type RunStatus = "completed" | "budget_exhausted" | "invalid_output" | "provider_error" | "timeout";

export interface ToolCallRecord {
  turn: number;
  name: string;
  arguments: unknown;
  ok: boolean;
  error?: string;
  summary: string;
  durationMs: number;
}

export interface LoopEvent {
  kind: "tool_call" | "turn" | "repair" | "note";
  message: string;
}

export interface LoopResult<T> {
  status: RunStatus;
  provider: string;
  model: string;
  servedModels: string[];
  submission?: T;
  /** Problems left in the accepted submission after the repair budget (e.g. invalid citations). */
  residualProblems: string[];
  failures: string[];
  toolCalls: ToolCallRecord[];
  repairRounds: number;
  turns: number;
  usage: { inputTokens: number; outputTokens: number; reasoningTokens: number; totalTokens: number; cachedInputTokens: number };
  durationMs: number;
}

export interface LoopOptions<T> {
  provider: LLMProvider;
  connector: RepositoryConnector;
  system: string;
  userMessage: string;
  submitTool: { name: string; description: string; schema: z.ZodType<T> };
  /** Returns problems to send back to the model (empty = accept). */
  validate: (submission: T, toolCalls: readonly ToolCallRecord[]) => string[];
  budgets: AgentBudgets;
  /** Extra non-repository tools are not supported; repository tools can be restricted. */
  repositoryTools?: boolean;
  onEvent?: (e: LoopEvent) => void;
}

function summarize(name: string, args: Record<string, unknown>, result: Record<string, unknown>): string {
  if (result.ok === false) return `error: ${JSON.stringify(result.error)}`;
  switch (name) {
    case "list_repository_files":
      return `${(result.files as unknown[]).length} files${args.path_prefix ? ` under ${args.path_prefix}` : ""}`;
    case "read_repository_file":
      return `${result.path} lines ${result.startLine}-${result.endLine} of ${result.totalLines}`;
    case "search_repository_code":
      return `"${args.query}" → ${result.totalMatches} matches`;
    case "get_repository_diff":
      return `${args.base}..${args.head}: ${(result.files as Array<{ path: string; status: string }>).map((f) => `${f.status} ${f.path}`).join(", ")}`;
    default:
      return "";
  }
}

export async function runAgentLoop<T>(o: LoopOptions<T>): Promise<LoopResult<T>> {
  const started = Date.now();
  const emit = (kind: LoopEvent["kind"], message: string) => o.onEvent?.({ kind, message });
  const tools: LLMToolDefinition[] = [
    ...(o.repositoryTools === false ? [] : repositoryToolDefinitions()),
    { name: o.submitTool.name, description: o.submitTool.description, parameters: toolParameters(o.submitTool.schema) },
  ];
  const session = o.provider.createSession({
    system: o.system,
    tools,
    maxOutputTokens: o.budgets.maxOutputTokensPerTurn,
    timeoutMs: o.budgets.requestTimeoutMs,
    toolChoice: "required",
  });

  const result: LoopResult<T> = {
    status: "invalid_output",
    provider: session.provider,
    model: session.model,
    servedModels: [],
    residualProblems: [],
    failures: [],
    toolCalls: [],
    repairRounds: 0,
    turns: 0,
    usage: { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, totalTokens: 0, cachedInputTokens: 0 },
    durationMs: 0,
  };
  const finish = (status: RunStatus) => {
    result.status = status;
    result.durationMs = Date.now() - started;
    return result;
  };
  const account = (t: LLMTurnResult) => {
    result.turns++;
    result.usage.inputTokens += t.usage.inputTokens;
    result.usage.outputTokens += t.usage.outputTokens;
    result.usage.reasoningTokens += t.usage.reasoningTokens;
    result.usage.totalTokens += t.usage.totalTokens;
    result.usage.cachedInputTokens += t.usage.cachedInputTokens;
    if (!result.servedModels.includes(t.model)) result.servedModels.push(t.model);
    emit("turn", `turn ${result.turns}: ${t.toolCalls.length} tool call(s), ${t.usage.totalTokens} tokens, status ${t.status}`);
  };

  let turn: LLMTurnResult;
  try {
    turn = await session.send({ userText: o.userMessage });
  } catch (e) {
    result.failures.push(e instanceof LLMError ? `${e.kind}: ${e.message}` : String(e));
    return finish(e instanceof LLMError && e.kind === "timeout" ? "timeout" : "provider_error");
  }

  let nudges = 0;
  let lastValidSubmission: T | undefined;
  let lastProblems: string[] = [];
  let repositoryCalls = 0;

  for (;;) {
    account(turn);
    if (turn.incompleteReason) result.failures.push(`turn ${result.turns} incomplete: ${turn.incompleteReason}`);

    const outputs: Array<{ callId: string; output: string }> = [];
    let accepted = false;

    for (const call of turn.toolCalls) {
      const t0 = Date.now();
      let args: Record<string, unknown>;
      try {
        args = JSON.parse(call.arguments || "{}");
      } catch {
        outputs.push({ callId: call.callId, output: JSON.stringify({ ok: false, error: { code: "invalid_arguments", message: "arguments are not valid JSON" } }) });
        result.toolCalls.push({ turn: result.turns, name: call.name, arguments: call.arguments, ok: false, error: "invalid JSON", summary: "", durationMs: 0 });
        continue;
      }

      if (call.name === o.submitTool.name) {
        const parsed = o.submitTool.schema.safeParse(args);
        let problems: string[];
        if (!parsed.success) {
          problems = parsed.error.issues.map((i) => `${i.path.join(".") || "submission"}: ${i.message}`);
        } else {
          lastValidSubmission = parsed.data;
          problems = o.validate(parsed.data, result.toolCalls);
        }
        lastProblems = problems;
        result.toolCalls.push({
          turn: result.turns,
          name: call.name,
          arguments: "(submission)",
          ok: problems.length === 0,
          ...(problems.length ? { error: `${problems.length} problem(s)` } : {}),
          summary: problems.length ? problems.slice(0, 3).join(" | ") : "accepted",
          durationMs: Date.now() - t0,
        });
        if (problems.length === 0) {
          result.submission = parsed.success ? parsed.data : undefined;
          accepted = true;
          emit("note", "submission accepted");
          break;
        }
        result.repairRounds++;
        emit("repair", `submission rejected (${problems.length} problem(s)): ${problems.slice(0, 3).join(" | ")}`);
        if (result.repairRounds > o.budgets.maxRepairRounds) {
          if (lastValidSubmission !== undefined) {
            result.submission = lastValidSubmission;
            result.residualProblems = problems;
            result.failures.push(`repair budget exhausted; submission kept with ${problems.length} unresolved problem(s)`);
            return finish("completed");
          }
          result.failures.push(`repair budget exhausted; no schema-valid submission: ${problems.slice(0, 5).join(" | ")}`);
          return finish("invalid_output");
        }
        outputs.push({
          callId: call.callId,
          output: JSON.stringify({ ok: false, error: { code: "submission_rejected", problems, instruction: `Fix these problems (re-read the source if needed) and call ${o.submitTool.name} again with the complete corrected result.` } }),
        });
        continue;
      }

      // repository tool
      if (repositoryCalls >= o.budgets.maxToolCalls) {
        outputs.push({ callId: call.callId, output: JSON.stringify({ ok: false, error: { code: "budget_exhausted", message: `Tool budget exhausted. Call ${o.submitTool.name} now with what you have.` } }) });
        result.toolCalls.push({ turn: result.turns, name: call.name, arguments: args, ok: false, error: "budget_exhausted", summary: "", durationMs: 0 });
        continue;
      }
      repositoryCalls++;
      const r = o.connector.call(call.name, args);
      const summary = summarize(call.name, args, r as Record<string, unknown>);
      result.toolCalls.push({
        turn: result.turns,
        name: call.name,
        arguments: args,
        ok: r.ok,
        ...(r.ok ? {} : { error: (r as { error: { message: string } }).error.message }),
        summary,
        durationMs: Date.now() - t0,
      });
      emit("tool_call", `${call.name}(${JSON.stringify(args)}) → ${summary}`);
      outputs.push({ callId: call.callId, output: JSON.stringify(r) });
    }

    if (accepted) return finish("completed");

    if (Date.now() - started > o.budgets.overallTimeoutMs) {
      result.failures.push("overall timeout");
      return finish("timeout");
    }
    if (result.usage.totalTokens > o.budgets.maxTotalTokens) {
      result.failures.push(`token budget exceeded (${result.usage.totalTokens} > ${o.budgets.maxTotalTokens})`);
      return finish("budget_exhausted");
    }
    if (result.turns >= o.budgets.maxTurns) {
      result.failures.push(`turn budget exhausted (${result.turns})`);
      if (lastValidSubmission !== undefined) {
        result.submission = lastValidSubmission;
        result.residualProblems = lastProblems;
        return finish("completed");
      }
      return finish("budget_exhausted");
    }

    try {
      if (turn.toolCalls.length === 0) {
        nudges++;
        if (nudges > 2) {
          result.failures.push("model stopped calling tools without submitting");
          return finish("invalid_output");
        }
        turn = await session.send({ userText: `Continue with the repository tools, or call ${o.submitTool.name} with the structured result.` });
      } else {
        turn = await session.send({ toolOutputs: outputs });
      }
    } catch (e) {
      result.failures.push(e instanceof LLMError ? `${e.kind}: ${e.message}` : String(e));
      return finish(e instanceof LLMError && e.kind === "timeout" ? "timeout" : "provider_error");
    }
  }
}
