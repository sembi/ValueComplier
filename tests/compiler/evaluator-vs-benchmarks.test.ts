/**
 * The runtime evaluator (lib/compiler/evaluator) must reproduce the private, hand-entered benchmark
 * tables. Benchmarks live in tests/ and are never visible to the agent or the test generator.
 */
import { describe, expect, it } from "vitest";
import { evaluate, domainEvidenceFromTrace } from "@/lib/compiler/evaluator";
import { executeScenario } from "@/lib/runner/execution";
import { REPORTFLOW_SCENARIOS } from "../benchmarks/reportflow/scenarios";
import { EXPECTED_UNITS as RF_EXPECTED } from "../benchmarks/reportflow/expectations";
import { RESOLVEAI_SCENARIOS } from "../benchmarks/resolveai/scenarios";
import { DISCOVERED_SCENARIOS } from "../benchmarks/resolveai/discovered-scenarios";
import { EXPECTED_UNITS as RA_EXPECTED } from "../benchmarks/resolveai/expectations";
import { POLICIES as RA_POLICIES } from "../benchmarks/resolveai/reference-evaluator";
import { CREDITSTACK_SCENARIOS, PAIRED_AUTO_RETRY } from "../benchmarks/creditstack/scenarios";
import { invoiceCents, overageCents } from "../benchmarks/creditstack/reference-evaluator";
import { CS, RA, RF } from "./helpers";

const evidenceOf = (repo: string, ref: string, actions: unknown[]) => {
  const t = executeScenario(repo, ref, actions);
  expect(t.status, JSON.stringify(t.rejection)).toBe("completed");
  return domainEvidenceFromTrace(t);
};

describe("ReportFlow: runtime evaluator == benchmark table", () => {
  const map = { per_successful_request: "original_successful_request", per_successful_execution: "successful_execution" } as const;
  for (const [bench, unit] of Object.entries(map))
    for (const s of REPORTFLOW_SCENARIOS)
      it(`${bench} / ${s.id}`, () => {
        const e = evaluate(RF(unit), s.actions, evidenceOf("reportflow", "v1.0.0", s.actions));
        expect(e.determinate).toBe(true);
        expect(e.units).toBe(RF_EXPECTED[bench as keyof typeof RF_EXPECTED][s.id as keyof (typeof RF_EXPECTED)["per_successful_request"]]);
        expect(e.charges.totalCents).toBe(e.units * 100);
      });
});

describe("ResolveAI: runtime evaluator == benchmark tables (incl. discovered behaviours)", () => {
  const DISCOVERED: Record<string, Record<string, number>> = {
    d1_redelivery_after_ai_involvement: { example_frozen: 0, autonomous_confirmed_only: 0, assumed_resolution: 0, closure_after_ai_answer: 0 },
    d2_approved_execution_without_answer: { example_frozen: 1, autonomous_confirmed_only: 0, assumed_resolution: 1, closure_after_ai_answer: 1 },
  };
  for (const [pid, p] of Object.entries(RA_POLICIES)) {
    const r = RA(p);
    for (const s of RESOLVEAI_SCENARIOS)
      it(`${pid} / ${s.id}`, () => {
        const e = evaluate(r, s.actions, evidenceOf("resolveai", "v1.2.0", s.actions));
        expect(e.determinate, e.reason).toBe(true);
        expect(e.units).toBe(RA_EXPECTED[pid][s.id as keyof (typeof RA_EXPECTED)["example_frozen"]]);
      });
    for (const s of DISCOVERED_SCENARIOS)
      it(`${pid} / ${s.id}`, () => {
        const e = evaluate(r, s.actions, evidenceOf("resolveai", "v1.2.0", s.actions));
        expect(e.units).toBe(DISCOVERED[s.id][pid]);
      });
  }
});

describe("CreditStack: runtime evaluator == brief table, from real domain evidence on every revision", () => {
  const SUCCESS: Record<string, number> = { c1_all_success: 110, c2_retry_recovers: 110, c3_retry_recovers_70: 90, c4_boundary_99: 100, c5_boundary_100: 101, c6_unrecovered_failures: 105, c7_duplicate_notification: 110, c8_identical_content: 110 };
  const ATTEMPTS: Record<string, number> = { c1_all_success: 110, c2_retry_recovers: 115, c3_retry_recovers_70: 95, c4_boundary_99: 100, c5_boundary_100: 101, c6_unrecovered_failures: 110, c7_duplicate_notification: 110, c8_identical_content: 110 };
  for (const ref of ["v1.0.0", "v1.1.0", "v1.2.0"])
    for (const s of CREDITSTACK_SCENARIOS)
      it(`${ref} / ${s.id}`, () => {
        const ev = evidenceOf("creditstack", ref, s.actions);
        const pages = evaluate(CS("successful_page"), s.actions, ev);
        const attempts = evaluate(CS("processing_attempt", true, true), s.actions, ev);
        expect([pages.units, attempts.units]).toEqual([SUCCESS[s.id], ATTEMPTS[s.id]]);
        expect(pages.charges.totalCents).toBe(invoiceCents(SUCCESS[s.id]));
        expect(pages.charges.usageCents).toBe(overageCents(SUCCESS[s.id]));
        expect(pages.charges.fixedFeeCents).toBe(2000);
      });

  it("paired automatic-retry scenario: 105 → 110 successful pages, 110 → 115 attempts", () => {
    const at = (ref: string, r: ReturnType<typeof CS>) => evaluate(r, PAIRED_AUTO_RETRY.actions, evidenceOf("creditstack", ref, PAIRED_AUTO_RETRY.actions)).units;
    expect([at("v1.0.0", CS("successful_page")), at("v1.1.0", CS("successful_page"))]).toEqual([105, 110]);
    expect([at("v1.0.0", CS("processing_attempt")), at("v1.1.0", CS("processing_attempt"))]).toEqual([110, 115]);
    expect(at("v1.1.0", CS("processing_attempt", true, false))).toBe(110);
  });
});
