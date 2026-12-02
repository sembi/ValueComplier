import { describe, expect, it } from "vitest";
import { executeScenario } from "@/lib/runner/execution";
import { reconcile } from "@/lib/reconciliation/reconcile";
import { buildManifest } from "@/lib/repository/manifest";
import { PAIRED_SMART_CLOSE_REGRESSION, RESOLVEAI_SCENARIOS } from "./scenarios";
import { POLICIES, referenceExpectation } from "./reference-evaluator";
import { EXPECTED_UNITS, REVISION_UNITS } from "./expectations";

const REFS = ["v1.0.0", "v1.1.0", "v1.2.0"] as const;
type SID = keyof (typeof EXPECTED_UNITS)["example_frozen"];

const run = (ref: string, actions: unknown[]) => {
  const trace = executeScenario("resolveai", ref, actions);
  expect(trace.status, JSON.stringify(trace.rejection)).toBe("completed");
  return trace;
};
const units = (ref: string, actions: unknown[]) => run(ref, actions).usage.reduce((a, u) => a + u.quantity, 0);

const matrix = (ref: string, policyId: string) =>
  Object.fromEntries(
    RESOLVEAI_SCENARIOS.map((s) => {
      const expected = referenceExpectation(s.actions, POLICIES[policyId]);
      expect(expected.undetermined, s.id).toEqual([]);
      return [s.id, reconcile({ expected, application: { quantity: units(ref, s.actions) } }).outcome];
    }),
  );
const ALL_MATCH = Object.fromEntries(RESOLVEAI_SCENARIOS.map((s) => [s.id, "match"]));

describe("ResolveAI reference evaluator agrees with hand-entered tables", () => {
  for (const policyId of Object.keys(EXPECTED_UNITS))
    for (const s of RESOLVEAI_SCENARIOS)
      it(`${policyId} / ${s.id}`, () => {
        expect(referenceExpectation(s.actions, POLICIES[policyId]).quantity).toBe(EXPECTED_UNITS[policyId][s.id as SID]);
      });
});

describe("every revision executes every scenario and emits its documented usage", () => {
  for (const ref of REFS)
    for (const s of RESOLVEAI_SCENARIOS)
      it(`${ref} / ${s.id}`, () => expect(units(ref, s.actions)).toBe(REVISION_UNITS[ref][s.id as SID]));
});

describe("v1.2.0 against commercial policies", () => {
  it("example policy: expected $2,$0,$2,$0,$0,$0,$2 = $6; application $2,$2,$2,$2,$2,$0,$2 = $12", () => {
    const exp = RESOLVEAI_SCENARIOS.map((s) => referenceExpectation(s.actions, POLICIES.example_frozen).amount);
    const act = RESOLVEAI_SCENARIOS.map((s) => units("v1.2.0", s.actions) * 200);
    expect(exp).toEqual([200, 0, 200, 0, 0, 0, 200]);
    expect(act).toEqual([200, 200, 200, 200, 200, 0, 200]);
    expect(exp.reduce((a, b) => a + b)).toBe(600);
    expect(act.reduce((a, b) => a + b)).toBe(1200);
  });

  it("example policy verdicts", () => {
    expect(matrix("v1.2.0", "example_frozen")).toEqual({
      ...ALL_MATCH,
      s2_silence_smart_close: "overbilling",
      s4_human_takeover: "overbilling",
      s5_reopened_in_window: "overbilling",
    });
  });

  it("autonomous-only policy additionally rejects human-approved execution", () => {
    expect(matrix("v1.2.0", "autonomous_confirmed_only")).toEqual({
      ...ALL_MATCH,
      s2_silence_smart_close: "overbilling",
      s3_approved_ai_execution: "overbilling",
      s4_human_takeover: "overbilling",
      s5_reopened_in_window: "overbilling",
    });
  });

  it("assumed-resolution policy accepts silence", () => {
    expect(matrix("v1.2.0", "assumed_resolution")).toEqual({
      ...ALL_MATCH,
      s4_human_takeover: "overbilling",
      s5_reopened_in_window: "overbilling",
    });
  });

  it("closure-after-AI-answer policy passes all seven scenarios", () => {
    expect(matrix("v1.2.0", "closure_after_ai_answer")).toEqual(ALL_MATCH);
  });

  it("the same app under a silence-accepting policy shows v1.1.0 underbilling silence", () => {
    expect(matrix("v1.1.0", "assumed_resolution").s2_silence_smart_close).toBe("underbilling");
  });
});

describe("paired Smart Close regression", () => {
  const { actions, baseRef, headRef } = PAIRED_SMART_CLOSE_REGRESSION;
  const expected = referenceExpectation(actions, POLICIES.example_frozen);

  it("frozen policy excludes inactivity closure: expected 0 units", () => expect(expected.quantity).toBe(0));

  it("v1.1.0 emits 0 units (match); v1.2.0 emits 1 unit (overbilling)", () => {
    expect(units(baseRef, actions)).toBe(0);
    expect(units(headRef, actions)).toBe(1);
    expect(reconcile({ expected, application: { quantity: units(baseRef, actions) } }).outcome).toBe("match");
    expect(reconcile({ expected, application: { quantity: units(headRef, actions) } }).outcome).toBe("overbilling");
  });

  it("v1.2.0's charge is caused by the Smart Close job during advance_clock, attributed to the system actor", () => {
    const t = run(headRef, actions);
    expect(t.usage).toHaveLength(1);
    expect(t.usage[0].causedByAction).toBe("advance_clock");
    const closure = t.events.find((e) => e.type === "conversation.closed")!;
    expect(closure).toMatchObject({ actor: "system:smart-close", attributes: { reason: "inactivity", handler: "ai" } });
    expect(t.usage[0].source).toEqual({ type: "conversation_closure", id: closure.id });
    expect(run(baseRef, actions).events.some((e) => e.type === "conversation.closed")).toBe(false);
  });

  it("billing implementation is byte-identical between v1.1.0 and v1.2.0", () => {
    const repo = buildManifest().repositories.find((r) => r.id === "resolveai")!;
    const files = (ref: string) => new Map(repo.revisions.find((r) => r.ref === ref)!.files.map((f) => [f.path, f.sha256]));
    const a = files(baseRef);
    const b = files(headRef);
    const billing = [...a.keys()].filter((p) => p.startsWith("src/billing/"));
    expect(billing.sort()).toEqual(["src/billing/usage-ledger.ts", "src/billing/usage-metering.ts"]);
    for (const p of billing) expect(b.get(p), p).toBe(a.get(p));
    expect(repo.revisions.find((r) => r.ref === headRef)!.changedFiles.some((p) => p.startsWith("src/billing/"))).toBe(false);
  });
});

describe("duplicate closure notification", () => {
  for (const ref of ["v1.1.0", "v1.2.0"])
    it(`${ref}: redelivery is ledgered as an ignored duplicate`, () => {
      const s = RESOLVEAI_SCENARIOS.find((x) => x.id === "s7_duplicate_closure_notification")!;
      const t = run(ref, s.actions);
      const step = t.steps.find((st) => (st.action as { type: string }).type === "redeliver_notification")!;
      expect(step.notifications.map((n) => n.deliveryAttempt)).toEqual([2]);
      expect(step.usage).toEqual([]);
      expect(step.ledger.map((l) => l.outcome)).toEqual(["duplicate_ignored"]);
      expect(t.usage).toHaveLength(1);
    });
});

describe("reopen without reversal", () => {
  it("v1.2.0 keeps the usage recorded at closure after a reopening within the window", () => {
    const s = RESOLVEAI_SCENARIOS.find((x) => x.id === "s5_reopened_in_window")!;
    const t = run("v1.2.0", s.actions);
    const reopen = t.events.find((e) => e.type === "issue.reopened")!;
    expect(reopen.attributes.hoursSinceClosure).toBeLessThan(24);
    expect(t.usage).toHaveLength(1);
    expect(t.usage[0].causedByAction).toBe("confirm_resolution");
  });
});
