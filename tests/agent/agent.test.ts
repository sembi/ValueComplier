/**
 * Offline tests of the agent machinery. The scripted provider below is a TEST DOUBLE used only
 * here to drive the loop deterministically; runtime code never falls back to it.
 */
import { describe, expect, it } from "vitest";
import { createRepositoryConnector } from "@/lib/repository/connector";
import { validateCitation } from "@/lib/agent/citations";
import { runAgentLoop, type AgentBudgets } from "@/lib/agent/loop";
import { INVESTIGATION_SYSTEM_PROMPT, COMPARISON_SYSTEM_PROMPT, COMPARISON_V2_SYSTEM_PROMPT, SCENARIO_SYSTEM_PROMPT, investigationUserMessage } from "@/lib/agent/prompts";
import { Investigation } from "@/lib/agent/schemas";
import type { LLMProvider, LLMTurnInput, LLMTurnResult } from "@/lib/agent/llm/provider";
import { getRuntimeProvider } from "@/lib/agent/llm";
import { LLMError } from "@/lib/agent/llm/provider";

const connector = createRepositoryConnector({ allowedRepositories: ["reportflow"] });
const scope = { repository: "reportflow", revisions: ["v1.0.0"] };
const lines = connector.fileLines("reportflow", "v1.0.0", "src/billing/usage-metering.ts")!;
const keyLine = lines.findIndex((l) => l.includes("usageKey:")) + 1;

describe("citation validation", () => {
  const base = { repository: "reportflow", revision: "v1.0.0", path: "src/billing/usage-metering.ts", startLine: keyLine, endLine: keyLine, excerpt: lines[keyLine - 1].trim() };
  it("accepts a verbatim excerpt", () => expect(validateCitation(connector, base, scope).valid).toBe(true));
  it("accepts excerpts copied with line-number prefixes", () =>
    expect(validateCitation(connector, { ...base, excerpt: `${String(keyLine).padStart(4)}| ${lines[keyLine - 1]}` }, scope).valid).toBe(true));
  it("rejects wrong line numbers", () => expect(validateCitation(connector, { ...base, startLine: 1, endLine: 2 }, scope).valid).toBe(false));
  it("rejects a fabricated path", () => expect(validateCitation(connector, { ...base, path: "src/billing/invoice.ts" }, scope).valid).toBe(false));
  it("rejects a fabricated excerpt", () => expect(validateCitation(connector, { ...base, excerpt: "usageKey: `request:${request.id}`" }, scope).valid).toBe(false));
  it("rejects a line range past the end of file", () => expect(validateCitation(connector, { ...base, startLine: 1, endLine: 9999 }, scope).valid).toBe(false));
  it("rejects other revisions and repositories", () => {
    expect(validateCitation(connector, { ...base, revision: "v1.1.0" }, scope).valid).toBe(false);
    expect(validateCitation(connector, { ...base, repository: "resolveai" }, scope).valid).toBe(false);
  });
});

describe("structured output schema", () => {
  it("requires findings to be consistent with noAmbiguityFound", () => {
    expect(Investigation.safeParse({ summary: "x", noAmbiguityFound: true, findings: [], categoryAssessments: [] }).success).toBe(false);
    expect(Investigation.safeParse({ summary: "x", noAmbiguityFound: true, noAmbiguityRationale: "y", findings: [], categoryAssessments: [] }).success).toBe(true);
  });
});

describe("prompts are product-agnostic", () => {
  for (const [name, p] of Object.entries({ INVESTIGATION_SYSTEM_PROMPT, COMPARISON_SYSTEM_PROMPT, COMPARISON_V2_SYSTEM_PROMPT, SCENARIO_SYSTEM_PROMPT }))
    it(name, () => {
      for (const term of [/reportflow/i, /resolveai/i, /creditstack/i, /smart.?close/i, /take.?over/i, /reopen/i, /\$\d/, /per request/i, /v1\.\d/, /benchmark/i, /expected/i])
        expect(p).not.toMatch(term);
    });
  it("user message contains only the provided inputs", () => {
    const m = investigationUserMessage({ promise: "P", productDescription: "D", repository: "R", revision: "V" });
    expect(m).toContain('"P"');
    expect(m).not.toMatch(/replay|silence|closure/i);
  });
});

describe("runtime provider configuration", () => {
  it("fails explicitly without credentials or with an unsupported provider (no fallback)", () => {
    expect(() => getRuntimeProvider({} as unknown as NodeJS.ProcessEnv)).toThrow(LLMError);
    expect(() => getRuntimeProvider({ LLM_PROVIDER: "other", OPENAI_API_KEY: "x" } as unknown as NodeJS.ProcessEnv)).toThrow(/not supported/);
  });
});

// ---- scripted test double (test-only) ----
function scripted(turns: Array<(input: LLMTurnInput) => Partial<LLMTurnResult>>): LLMProvider {
  return {
    name: "scripted-test-double",
    model: "none",
    createSession() {
      let i = 0;
      return {
        provider: "scripted-test-double",
        model: "none",
        async send(input) {
          const f = turns[Math.min(i++, turns.length - 1)];
          return { responseId: `r${i}`, model: "none", text: "", toolCalls: [], usage: { inputTokens: 10, outputTokens: 10, reasoningTokens: 0, totalTokens: 20, cachedInputTokens: 0 }, status: "completed", ...f(input) };
        },
      };
    },
  };
}
const budgets: AgentBudgets = { maxToolCalls: 2, maxTurns: 6, maxTotalTokens: 10_000, maxOutputTokensPerTurn: 1000, requestTimeoutMs: 1000, overallTimeoutMs: 60_000, maxRepairRounds: 1 };
const validFinding = {
  title: "t",
  category: "retries_and_replays",
  behaviour: "b",
  sourceReferences: [{ repository: "reportflow", revision: "v1.0.0", path: "src/billing/usage-metering.ts", startLine: keyLine, endLine: keyLine, excerpt: lines[keyLine - 1].trim() }],
  evidenceType: "direct_code",
  scenario: { description: "d", steps: ["s"] },
  interpretations: [
    { label: "a", description: "a", financialImplication: "$1" },
    { label: "b", description: "b", financialImplication: "$2" },
  ],
  ownerQuestion: "q?",
  instrumentation: { readiness: "observable", observableSignals: [], missingEvidence: [] },
};
const submission = (f: unknown) => ({ summary: "s", noAmbiguityFound: false, findings: [f], categoryAssessments: [] });
const call = (name: string, args: unknown, id = name) => ({ toolCalls: [{ callId: id, name, arguments: JSON.stringify(args) }] });
const run = (provider: LLMProvider) =>
  runAgentLoop({
    provider,
    connector,
    system: "s",
    userMessage: "u",
    submitTool: { name: "submit_investigation", description: "d", schema: Investigation },
    validate: (inv) => inv.findings.flatMap((f) => f.sourceReferences).flatMap((r) => (validateCitation(connector, r, scope).valid ? [] : ["bad citation"])),
    budgets,
  });

describe("agent loop (scripted test double)", () => {
  it("executes real tool calls and accepts a valid submission", async () => {
    const r = await run(scripted([() => call("read_repository_file", { repository: "reportflow", revision: "v1.0.0", path: "src/billing/usage-metering.ts" }), () => call("submit_investigation", submission(validFinding))]));
    expect(r.status).toBe("completed");
    expect(r.toolCalls[0]).toMatchObject({ name: "read_repository_file", ok: true });
    expect(r.submission?.findings).toHaveLength(1);
  });

  it("sends citation problems back for repair, then flags residual problems instead of hiding them", async () => {
    const bad = { ...validFinding, sourceReferences: [{ ...validFinding.sourceReferences[0], excerpt: "invented code" }] };
    const seen: LLMTurnInput[] = [];
    const r = await run(scripted([() => call("submit_investigation", submission(bad)), (i) => (seen.push(i), call("submit_investigation", submission(bad), "x2")), () => call("submit_investigation", submission(bad), "x3")]));
    expect(JSON.stringify(seen[0].toolOutputs)).toContain("submission_rejected");
    expect(r.status).toBe("completed");
    expect(r.residualProblems).toEqual(["bad citation"]);
    expect(r.failures.join()).toContain("repair budget exhausted");
  });

  it("reports invalid_output when no schema-valid submission arrives", async () => {
    const r = await run(scripted([() => call("submit_investigation", { summary: 1 })]));
    expect(r.status).toBe("invalid_output");
  });

  it("enforces the tool-call budget", async () => {
    const read = () => call("read_repository_file", { repository: "reportflow", revision: "v1.0.0", path: "README.md" });
    const r = await run(scripted([read, read, read, () => call("submit_investigation", submission(validFinding))]));
    expect(r.toolCalls.filter((c) => c.error === "budget_exhausted")).toHaveLength(1);
    expect(r.status).toBe("completed");
  });

  it("enforces the turn budget", async () => {
    const r = await run(scripted([() => call("list_repository_files", { repository: "reportflow", revision: "v1.0.0" })]));
    expect(r.status).toBe("budget_exhausted");
  });

  it("surfaces provider errors without substituting output", async () => {
    const failing: LLMProvider = { name: "x", model: "m", createSession: () => ({ provider: "x", model: "m", send: async () => { throw new LLMError("model_unavailable", "no such model", 404); } }) };
    const r = await run(failing);
    expect(r.status).toBe("provider_error");
    expect(r.submission).toBeUndefined();
    expect(r.failures[0]).toContain("model_unavailable");
  });
});
