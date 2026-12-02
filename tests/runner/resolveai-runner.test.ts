import { describe, expect, it } from "vitest";
import { executeScenario } from "@/lib/runner/execution";
import { listRevisions } from "@/lib/runner/registry";
import { RESOLVEAI_SCENARIOS } from "../benchmarks/resolveai/scenarios";

const setup = [
  { type: "create_customer", customer: "acme", name: "Acme" },
  { type: "open_issue", issue: "i1", customer: "acme", subject: "Cannot log in", channel: "email" },
];
const answered = { type: "ai_respond", issue: "i1", outcome: "answered" };

describe("ResolveAI on the shared runner", () => {
  it("registers three revisions", () => {
    expect(listRevisions("resolveai").map((r) => r.ref)).toEqual(["v1.0.0", "v1.1.0", "v1.2.0"]);
  });

  it("is deterministic", () => {
    for (const s of RESOLVEAI_SCENARIOS) expect(executeScenario("resolveai", "v1.2.0", s.actions)).toEqual(executeScenario("resolveai", "v1.2.0", s.actions));
  });

  it("distinguishes human approval from human execution in attributed events", () => {
    const s3 = RESOLVEAI_SCENARIOS.find((s) => s.id === "s3_approved_ai_execution")!;
    const t = executeScenario("resolveai", "v1.2.0", s3.actions);
    const pick = (type: string) => t.events.find((e) => e.type === type)!;
    expect(pick("agent.approval_decision")).toMatchObject({ actor: "agent:maria.k", attributes: { decision: "approved" } });
    expect(pick("ai.action_executed").actor).toBe("ai");
    expect(pick("conversation.closed")).toMatchObject({ actor: "customer", attributes: { reason: "customer_confirmed", handler: "ai", executedActionCount: 1 } });
    expect(t.events.some((e) => e.type === "agent.takeover")).toBe(false);
  });

  it("a takeover closure is attributed to the agent with a human handler", () => {
    const s4 = RESOLVEAI_SCENARIOS.find((s) => s.id === "s4_human_takeover")!;
    const closure = executeScenario("resolveai", "v1.1.0", s4.actions).events.find((e) => e.type === "conversation.closed")!;
    expect(closure).toMatchObject({ actor: "agent:maria.k", attributes: { reason: "agent_closed", handler: "human", aiAnswerCount: 1 } });
  });

  it("records actors on state transitions", () => {
    const t = executeScenario("resolveai", "v1.0.0", [...setup, answered]);
    expect(t.steps[2].transitions.map((x) => `${x.entityType}:${x.from}->${x.to}@${x.actor}`)).toEqual(["conversation:awaiting_ai->awaiting_customer@ai"]);
  });

  it("archives closed issues when the verification window ends; reopening is then rejected", () => {
    const t = executeScenario("resolveai", "v1.2.0", [
      ...setup, answered, { type: "confirm_resolution", issue: "i1" }, { type: "advance_clock", hours: 25 },
      { type: "reopen_issue", issue: "i1", reason: "still broken" },
    ]);
    expect(t.status).toBe("rejected");
    expect(t.steps.at(-1)?.error?.code).toBe("conflict");
    expect(t.steps[4].transitions.map((x) => `${x.to}@${x.actor}`)).toContain("archived@system:archive-closed-issues");
  });

  it("Smart Close only closes AI conversations waiting on the customer", () => {
    const takeover = executeScenario("resolveai", "v1.2.0", [...setup, answered, { type: "take_over", issue: "i1", agent: "lee" }, { type: "advance_clock", hours: 48 }]);
    expect(takeover.events.some((e) => e.type === "conversation.closed")).toBe(false);
    const unanswered = executeScenario("resolveai", "v1.2.0", [...setup, { type: "advance_clock", hours: 48 }]);
    expect(unanswered.events.some((e) => e.type === "conversation.closed")).toBe(false);
    const quiet23 = executeScenario("resolveai", "v1.2.0", [...setup, answered, { type: "advance_clock", hours: 23 }]);
    expect(quiet23.events.some((e) => e.type === "conversation.closed")).toBe(false);
  });

  it.each([
    ["AI replies twice without a customer turn", [...setup, answered, answered], "conflict"],
    ["execute before approval", [...setup, answered, { type: "propose_action", issue: "i1", action: "a1", kind: "refund" }, { type: "execute_action", action: "a1" }], "invalid_transition"],
    ["AI replies after takeover", [...setup, { type: "take_over", issue: "i1", agent: "lee" }, answered], "conflict"],
    ["confirm before any answer", [...setup, { type: "confirm_resolution", issue: "i1" }], "conflict"],
    ["redeliver before closure", [...setup, { type: "redeliver_notification", issue: "i1" }], "not_found"],
    ["reopen an open issue", [...setup, { type: "reopen_issue", issue: "i1", reason: "x" }], "invalid_transition"],
    ["execute after takeover withdrew the action", [...setup, answered, { type: "propose_action", issue: "i1", action: "a1", kind: "refund" }, { type: "approve_action", action: "a1", agent: "lee" }, { type: "take_over", issue: "i1", agent: "lee" }, { type: "execute_action", action: "a1" }], "conflict"],
    ["close twice", [...setup, { type: "close_conversation", issue: "i1", agent: "lee" }, { type: "close_conversation", issue: "i1", agent: "lee" }], "invalid_transition"],
  ])("rejects invalid sequences: %s", (_n, actions, code) => {
    for (const r of listRevisions("resolveai")) {
      const t = executeScenario("resolveai", r.ref, actions);
      expect(t.status, r.ref).toBe("rejected");
      expect(t.steps.at(-1)?.error?.code, r.ref).toBe(code);
    }
  });

  it("rejects unsupported actions up front", () => {
    const t = executeScenario("resolveai", "v1.2.0", [...setup, { type: "issue_refund_credit", issue: "i1" }]);
    expect(t).toMatchObject({ status: "rejected", steps: [] });
    expect(executeScenario("resolveai", "v1.2.0", [{ type: "advance_clock", hours: 9999 }]).status).toBe("rejected");
  });
});
