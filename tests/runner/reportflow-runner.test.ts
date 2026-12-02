import { describe, expect, it } from "vitest";
import { executeScenario } from "@/lib/runner/execution";
import { listRevisions } from "@/lib/runner/registry";
import { REPORTFLOW_SCENARIOS } from "../benchmarks/reportflow/scenarios";

const s2 = REPORTFLOW_SCENARIOS.find((s) => s.id === "s2_success_then_replay")!;
const base = [
  { type: "create_customer", customer: "acme", name: "Acme" },
  { type: "submit_report_request", request: "r1", customer: "acme", template: "inventory-aging", parameters: { warehouse: "RTM-2" }, execution: "e1" },
];

describe("runner", () => {
  it("registers the ReportFlow revisions", () => {
    expect(listRevisions("reportflow").map((r) => r.ref)).toEqual(["v1.0.0", "v1.1.0", "v1.2.0", "v1.2.1", "v1.2.2"]);
  });

  it("is deterministic", () => {
    for (const r of listRevisions("reportflow")) {
      expect(executeScenario("reportflow", r.ref, s2.actions)).toEqual(executeScenario("reportflow", r.ref, s2.actions));
    }
  });

  it("traces usage to the action that caused it", () => {
    const t = executeScenario("reportflow", "v1.0.0", s2.actions);
    expect(t.usage.map((u) => [u.causedByStep, u.causedByAction, u.usageKey])).toEqual([
      [3, "complete_execution", "execution:exe_0001"],
      [6, "complete_execution", "execution:exe_0002"],
    ]);
    expect(t.usage[1].related.executionId).toBe("exe_0002");
  });

  it("records state transitions", () => {
    const t = executeScenario("reportflow", "v1.2.0", s2.actions);
    expect(t.steps[4].transitions.map((x) => `${x.entityType}:${x.from}->${x.to}`)).toEqual(["report_execution:null->queued"]);
    expect(t.steps[6].transitions.map((x) => `${x.entityType}:${x.from}->${x.to}`)).toEqual(["report_execution:running->succeeded"]);
    // v1.2.0 keys usage on the request, so the replay's success is ledgered as an ignored duplicate.
    expect(t.steps[6].ledger.map((l) => [l.usageKey, l.outcome])).toEqual([["request:req_0001", "duplicate_ignored"]]);
  });

  it("rejects unsupported actions before executing anything", () => {
    const t = executeScenario("reportflow", "v1.0.0", [...base, { type: "refund_customer", customer: "acme" }]);
    expect(t.status).toBe("rejected");
    expect(t.rejection?.step).toBe(2);
    expect(t.steps).toHaveLength(0);
  });

  it.each([
    ["complete before start", [...base, { type: "complete_execution", execution: "e1", outcome: "succeeded" }], "invalid_transition"],
    ["replay of an unfinished execution", [...base, { type: "replay_execution", source: "e1", execution: "e2" }], "conflict"],
    ["redeliver before completion", [...base, { type: "redeliver_notification", execution: "e1" }], "not_found"],
    ["failed without reason", [...base, { type: "start_execution", execution: "e1" }, { type: "complete_execution", execution: "e1", outcome: "failed" }], "validation_failed"],
    ["unknown customer reference", [{ ...base[1], customer: "nobody" }], "not_found"],
    ["invalid template parameters", [base[0], { ...base[1], parameters: { period: "2026-10" } }], "validation_failed"],
    ["double start", [...base, { type: "start_execution", execution: "e1" }, { type: "start_execution", execution: "e1" }], "invalid_transition"],
  ])("rejects impossible transitions: %s", (_name, actions, code) => {
    const t = executeScenario("reportflow", "v1.1.0", actions);
    expect(t.status).toBe("rejected");
    expect(t.steps.at(-1)?.error?.code).toBe(code);
  });

  it("disallows a second replay while one is in progress", () => {
    const t = executeScenario("reportflow", "v1.0.0", [
      ...base,
      { type: "start_execution", execution: "e1" },
      { type: "complete_execution", execution: "e1", outcome: "failed", failureReason: "timeout" },
      { type: "replay_execution", source: "e1", execution: "e2" },
      { type: "replay_execution", source: "e1", execution: "e3" },
    ]);
    expect(t.steps.at(-1)?.error?.code).toBe("conflict");
  });
});
