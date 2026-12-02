import { describe, expect, it } from "vitest";
import { executeScenario } from "@/lib/runner/execution";
import { reconcile } from "@/lib/reconciliation/reconcile";
import { DISCOVERED_SCENARIOS } from "./discovered-scenarios";
import { POLICIES, referenceExpectation } from "./reference-evaluator";

/**
 * Hand-entered review of expected units (one $2 unit per qualifying issue) under explicitly defined
 * policies (see reference-evaluator.ts POLICIES and docs/RESOLVEAI.md):
 *
 * d1 — the only closure happened before any AI involvement; the issue is open again at the end.
 *      No policy treats an agent closure with no AI involvement as an AI resolution: 0 everywhere.
 * d2 — the AI performed an approved refund and the customer confirmed; there was no conversational answer.
 *      example_frozen and assumed_resolution accept approved AI execution (1); autonomous_confirmed_only
 *      excludes human approval (0); closure_after_ai_answer accepts approved AI execution (1).
 */
const EXPECTED: Record<string, Record<string, number>> = {
  d1_redelivery_after_ai_involvement: { example_frozen: 0, autonomous_confirmed_only: 0, assumed_resolution: 0, closure_after_ai_answer: 0 },
  d2_approved_execution_without_answer: { example_frozen: 1, autonomous_confirmed_only: 0, assumed_resolution: 1, closure_after_ai_answer: 1 },
};
/** Units the application revisions actually emit (verified below through the runner). */
const EMITTED: Record<string, Record<string, number>> = {
  d1_redelivery_after_ai_involvement: { "v1.0.0": 0, "v1.1.0": 1, "v1.2.0": 1 },
  d2_approved_execution_without_answer: { "v1.0.0": 1, "v1.1.0": 0, "v1.2.0": 0 },
};

const run = (ref: string, actions: unknown[]) => {
  const t = executeScenario("resolveai", ref, actions);
  expect(t.status, JSON.stringify(t.rejection)).toBe("completed");
  return t;
};

describe("discovered behaviours: independent expectations", () => {
  for (const s of DISCOVERED_SCENARIOS)
    for (const policyId of Object.keys(POLICIES))
      it(`${s.id} / ${policyId}`, () => {
        const e = referenceExpectation(s.actions, POLICIES[policyId]);
        expect(e.undetermined).toEqual([]);
        expect(e.quantity).toBe(EXPECTED[s.id][policyId]);
      });
});

describe("discovered behaviours: application revisions", () => {
  for (const s of DISCOVERED_SCENARIOS)
    for (const ref of ["v1.0.0", "v1.1.0", "v1.2.0"])
      it(`${ref} / ${s.id} emits ${EMITTED[s.id][ref]}`, () => expect(run(ref, s.actions).usage.length).toBe(EMITTED[s.id][ref]));

  it("d1 on v1.2.0: the charge is recorded at the redelivery step for the historical closure", () => {
    const t = run("v1.2.0", DISCOVERED_SCENARIOS[0].actions);
    const closure = t.events.find((e) => e.type === "conversation.closed")!;
    expect(closure).toMatchObject({ actor: "agent:maria.k", attributes: { aiAnswerCount: 0, handler: "ai" } });
    expect(t.usage).toHaveLength(1);
    expect(t.usage[0]).toMatchObject({ causedByAction: "redeliver_notification", usageKey: `closure:${closure.id}` });
    // The first delivery of the same notification (at close time) recorded nothing.
    const closeStep = t.steps.find((s) => (s.action as { type: string }).type === "close_conversation")!;
    expect(closeStep.notifications).toHaveLength(1);
    expect(closeStep.usage).toEqual([]);
  });

  it("d2 on v1.2.0: confirmed approved AI execution records nothing", () => {
    const t = run("v1.2.0", DISCOVERED_SCENARIOS[1].actions);
    expect(t.events.find((e) => e.type === "agent.approval_decision")?.actor).toBe("agent:maria.k");
    expect(t.events.find((e) => e.type === "ai.action_executed")?.actor).toBe("ai");
    expect(t.events.find((e) => e.type === "conversation.closed")?.attributes).toMatchObject({ reason: "customer_confirmed", aiAnswerCount: 0, executedActionCount: 1 });
    expect(t.usage).toEqual([]);
  });

  it("verdicts on v1.2.0 per policy", () => {
    const verdict = (i: number, p: string) =>
      reconcile({ expected: referenceExpectation(DISCOVERED_SCENARIOS[i].actions, POLICIES[p]), application: { quantity: run("v1.2.0", DISCOVERED_SCENARIOS[i].actions).usage.length } }).outcome;
    expect(Object.keys(POLICIES).map((p) => verdict(0, p))).toEqual(["overbilling", "overbilling", "overbilling", "overbilling"]);
    expect(Object.keys(POLICIES).map((p) => verdict(1, p))).toEqual(["underbilling", "match", "underbilling", "underbilling"]);
  });
});
