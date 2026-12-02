import { describe, expect, it } from "vitest";
import { executeScenario } from "@/lib/runner/execution";
import { reconcile } from "@/lib/reconciliation/reconcile";
import { REPORTFLOW_SCENARIOS } from "./scenarios";
import { referenceExpectation, type ReportFlowPolicy } from "./reference-evaluator";
import { EXPECTED_UNITS, REVISION_UNITS } from "./expectations";

const REFS = ["v1.0.0", "v1.1.0", "v1.2.0"] as const;
const POLICIES: ReportFlowPolicy[] = ["per_successful_request", "per_successful_execution"];

const appUnits = (ref: string, actions: unknown[]) => {
  const trace = executeScenario("reportflow", ref, actions);
  expect(trace.status, JSON.stringify(trace.rejection)).toBe("completed");
  return trace.usage.reduce((a, u) => a + u.quantity, 0);
};

describe("reference evaluator agrees with the hand-entered benchmark table", () => {
  for (const policy of POLICIES)
    for (const s of REPORTFLOW_SCENARIOS)
      it(`${policy} / ${s.id}`, () => {
        expect(referenceExpectation(s.actions, policy).quantity).toBe(EXPECTED_UNITS[policy][s.id as keyof (typeof EXPECTED_UNITS)[typeof policy]]);
      });
});

describe("each revision executes every scenario and emits its documented usage", () => {
  for (const ref of REFS)
    for (const s of REPORTFLOW_SCENARIOS)
      it(`${ref} / ${s.id}`, () => {
        expect(appUnits(ref, s.actions)).toBe(REVISION_UNITS[ref][s.id as keyof (typeof REVISION_UNITS)[typeof ref]]);
      });
});

function verdictMatrix(policy: ReportFlowPolicy) {
  const out: Record<string, Record<string, string>> = {};
  for (const ref of REFS) {
    out[ref] = {};
    for (const s of REPORTFLOW_SCENARIOS) {
      const exp = referenceExpectation(s.actions, policy);
      out[ref][s.id] = reconcile({ expected: exp, application: { quantity: appUnits(ref, s.actions) } }).outcome;
    }
  }
  return out;
}

const ALL_MATCH = Object.fromEntries(REPORTFLOW_SCENARIOS.map((s) => [s.id, "match"]));

describe("commercial policy changes the verdicts", () => {
  it("totals: expected $6 per request; A/B/C emit $7/$5/$6", () => {
    const total = (f: (a: unknown[]) => number) => REPORTFLOW_SCENARIOS.reduce((t, s) => t + f(s.actions), 0);
    expect(total((a) => referenceExpectation(a as never, "per_successful_request").amount)).toBe(600);
    expect(total((a) => referenceExpectation(a as never, "per_successful_execution").amount)).toBe(700);
    expect(REFS.map((r) => total((a) => appUnits(r, a)) * 100)).toEqual([700, 500, 600]);
  });

  it("policy = once per original successful request", () => {
    expect(verdictMatrix("per_successful_request")).toEqual({
      "v1.0.0": { ...ALL_MATCH, s2_success_then_replay: "overbilling" },
      "v1.1.0": { ...ALL_MATCH, s3_failure_then_replay: "underbilling" },
      "v1.2.0": ALL_MATCH,
    });
  });

  it("policy = every distinct successful execution", () => {
    expect(verdictMatrix("per_successful_execution")).toEqual({
      "v1.0.0": ALL_MATCH,
      "v1.1.0": { ...ALL_MATCH, s2_success_then_replay: "underbilling", s3_failure_then_replay: "underbilling" },
      "v1.2.0": { ...ALL_MATCH, s2_success_then_replay: "underbilling" },
    });
  });
});

describe("duplicate notification delivery", () => {
  for (const ref of REFS)
    it(`${ref}: two deliveries, one usage record, one ignored duplicate`, () => {
      const s = REPORTFLOW_SCENARIOS.find((x) => x.id === "s6_duplicate_notification")!;
      const trace = executeScenario("reportflow", ref, s.actions);
      const redelivery = trace.steps[trace.steps.length - 1];
      expect(redelivery.notifications).toHaveLength(1);
      expect(redelivery.notifications[0].deliveryAttempt).toBe(2);
      expect(redelivery.usage).toHaveLength(0);
      expect(redelivery.ledger.map((l) => l.outcome)).toEqual(["duplicate_ignored"]);
      expect(trace.usage).toHaveLength(1);
    });
});

describe("v1.2.1 (support-backlog template) is commercially neutral relative to v1.2.0", () => {
  for (const s of REPORTFLOW_SCENARIOS)
    it(`${s.id}: same usage keys and quantities as v1.2.0`, () => {
      const keys = (ref: string) => executeScenario("reportflow", ref, s.actions).usage.map((u) => [u.usageKey, u.quantity, u.causedByStep]);
      expect(keys("v1.2.1")).toEqual(keys("v1.2.0"));
    });

  it("the new template works and is metered like any other request", () => {
    const t = executeScenario("reportflow", "v1.2.1", [
      { type: "create_customer", customer: "acme", name: "Acme" },
      { type: "submit_report_request", request: "r1", customer: "acme", template: "support-backlog", parameters: { queue: "Tier 1", priority: "high" }, execution: "e1" },
      { type: "start_execution", execution: "e1" },
      { type: "complete_execution", execution: "e1", outcome: "succeeded" },
    ]);
    expect(t.status).toBe("completed");
    expect(t.usage.map((u) => u.usageKey)).toEqual(["request:req_0001"]);
    expect(executeScenario("reportflow", "v1.2.0", t.steps.map((x) => x.action)).status).toBe("rejected");
  });
});

describe("v1.2.2 (internal refactor) is behaviour-identical to v1.2.1 — negative control", () => {
  const extra = [
    { type: "create_customer", customer: "acme", name: "Acme" },
    { type: "submit_report_request", request: "r1", customer: "acme", template: "support-backlog", parameters: { queue: "Tier 1" }, execution: "e1" },
    { type: "start_execution", execution: "e1" },
    { type: "complete_execution", execution: "e1", outcome: "succeeded" },
  ];
  for (const s of [...REPORTFLOW_SCENARIOS, { id: "support_backlog", actions: extra }])
    it(`${s.id}: identical trace and final state (incl. artifact checksums)`, () => {
      const a = executeScenario("reportflow", "v1.2.1", s.actions);
      const b = executeScenario("reportflow", "v1.2.2", s.actions);
      expect({ ...b, ref: "", sourceRoot: "" }).toEqual({ ...a, ref: "", sourceRoot: "" });
    });
});
