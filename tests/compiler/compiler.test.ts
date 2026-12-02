import { beforeAll, describe, expect, it } from "vitest";
import { evaluate, domainEvidenceFromTrace } from "@/lib/compiler/evaluator";
import { validatePolicyProvenance, policyContentHash, type CommercialPolicy } from "@/lib/compiler/policy";
import { approvePolicy, compilePolicy, verifyApprovedPolicy } from "@/lib/compiler/compile";
import { executeAppLevel, type AcceptanceScenario } from "@/lib/compiler/run";
import { reconcileReceipt, type StripeReceipt, type StripeStatus } from "@/lib/compiler/billing";
import { runAcrossRevisions } from "@/lib/compiler/regress";
import { sign, verify, SignatureError } from "@/lib/compiler/signing";
import { assessVerifiability } from "@/lib/compiler/capabilities";
import { executeScenario } from "@/lib/runner/execution";
import type { LLMProvider, LLMTurnResult } from "@/lib/agent/llm/provider";
import { REPORTFLOW_SCENARIOS } from "../benchmarks/reportflow/scenarios";
import { CREDITSTACK_SCENARIOS } from "../benchmarks/creditstack/scenarios";
import { CS, RF, rules } from "./helpers";

beforeAll(() => {
  process.env.RUN_SIGNING_SECRET = "test-only-signing-secret-0123456789";
});

function policyFor(r: CommercialPolicy["rules"], repository: string, revision: string): CommercialPolicy {
  const draft: CommercialPolicy = {
    schemaVersion: 1,
    policyId: "pol_test",
    version: 1,
    status: "draft",
    promise: "test",
    repository,
    revision,
    investigation: { runId: "inv_test", recorded: true, mode: "full" },
    decisions: [{ index: 1, answer: "test decision", status: "approved" }],
    decisionsApplied: [{ decision: 1, dimensions: Object.keys(r).filter((k) => k !== "kind" && (r as unknown as Record<string, { provenance: string }>)[k].provenance === "decision:1"), supported: true, resolvesFindings: [], note: "" }],
    billableEntity: "test",
    rules: r,
    evidence: [],
    unresolved: [],
    verifiability: assessVerifiability(r, repository, revision),
    createdAt: new Date().toISOString(),
  };
  return verifyApprovedPolicy(approvePolicy(draft));
}
const scenario = (id: string, actions: Array<Record<string, unknown>>): AcceptanceScenario => ({ id, title: id, plainEnglish: id, purpose: "normal", origin: "user_authored", actions });

describe("policy provenance (no silent resolution, no substitution)", () => {
  const decisions = [{ index: 1, answer: "Charge once per request", status: "approved" as const }];
  it("rejects a commercial dimension attributed to the promise", () => {
    const r = rules("reportflow", { unitPriceCents: 100, billableUnit: "original_successful_request", duplicateNotifications: "not_billable" });
    (r as { billableUnit: { provenance: string } }).billableUnit.provenance = "promise";
    const p = validatePolicyProvenance({ rules: r, decisions, decisionsApplied: [{ decision: 1, dimensions: ["duplicateNotifications"], supported: true, resolvesFindings: [1], note: "" }], unresolved: [] });
    expect(p.join()).toMatch(/billableUnit: only prices/);
  });
  it("rejects an unsupported decision that sets a dimension", () => {
    const r = RF("original_successful_request");
    const p = validatePolicyProvenance({ rules: r, decisions, decisionsApplied: [{ decision: 1, dimensions: ["billableUnit"], supported: false, resolvesFindings: [], note: "" }], unresolved: [] });
    expect(p.join()).toMatch(/unsupported and must not set/);
  });
  it("accepts undecided dimensions with unresolved provenance", () => {
    const r = rules("reportflow", { unitPriceCents: 100, billableUnit: "undecided", duplicateNotifications: "undecided" });
    expect(validatePolicyProvenance({ rules: r, decisions: [{ index: 1, answer: "defer", status: "deferred" }], decisionsApplied: [{ decision: 1, dimensions: [], supported: true, resolvesFindings: [], note: "" }], unresolved: [{ question: "q", reason: "deferred", detail: "", decision: 1 }] })).toEqual([]);
  });
});

describe("signing", () => {
  it("rejects tampered policies and receipts", () => {
    const signed = approvePolicy({ ...policyFor(RF("successful_execution"), "reportflow", "v1.0.0"), status: "draft" });
    const tampered = { ...signed, payload: { ...signed.payload, rules: RF("original_successful_request") } };
    expect(() => verifyApprovedPolicy(tampered)).toThrow(SignatureError);
    const r = sign("stripe_receipt", { customerId: "cus_1" });
    expect(() => verify("stripe_receipt", { ...r, payload: { customerId: "cus_attacker" } })).toThrow(SignatureError);
    expect(() => verify("policy", r)).toThrow(SignatureError);
  });
  it("hash covers content", () => {
    const p = policyFor(RF("successful_execution"), "reportflow", "v1.0.0");
    expect(policyContentHash({ ...p, promise: "changed" })).not.toBe(p.hash);
  });
});

describe("evaluator: undecided dimensions", () => {
  const s2 = REPORTFLOW_SCENARIOS.find((s) => s.id === "s2_success_then_replay")!;
  const ev = domainEvidenceFromTrace(executeScenario("reportflow", "v1.0.0", s2.actions));
  it("is inconclusive when the outcome depends on an undecided dimension", () => {
    const e = evaluate(rules("reportflow", { unitPriceCents: 100, billableUnit: "undecided", duplicateNotifications: "undecided" }), s2.actions, ev);
    expect(e.determinate).toBe(false);
    expect(e.dependsOn).toEqual(["billableUnit"]);
  });
  it("is determinate when the undecided dimension does not matter for the scenario", () => {
    const s1 = REPORTFLOW_SCENARIOS[0];
    const e = evaluate(rules("reportflow", { unitPriceCents: 100, billableUnit: "undecided", duplicateNotifications: "undecided" }), s1.actions, domainEvidenceFromTrace(executeScenario("reportflow", "v1.0.0", s1.actions)));
    expect(e).toMatchObject({ determinate: true, units: 1 });
  });
  it("is inconclusive when a price is undecided", () => {
    const e = evaluate(rules("reportflow", { unitPriceCents: "undecided", billableUnit: "successful_execution", duplicateNotifications: "not_billable" }), s2.actions, ev);
    expect(e.determinate).toBe(false);
    expect(e.reason).toMatch(/price/);
  });
});

describe("application-level verdicts", () => {
  it("replay: overbilling under once-per-request, passed under per-execution, with the responsible step", () => {
    const s2 = REPORTFLOW_SCENARIOS.find((s) => s.id === "s2_success_then_replay")!;
    const once = executeAppLevel(policyFor(RF("original_successful_request"), "reportflow", "v1.0.0"), scenario("s2", s2.actions), "v1.0.0");
    expect(once.verdict).toBe("application_overbilling");
    expect(once.discrepancies).toEqual([{ step: 6, action: "complete_execution", expectedUnits: 0, appUnits: 1 }]);
    expect(executeAppLevel(policyFor(RF("successful_execution"), "reportflow", "v1.0.0"), scenario("s2", s2.actions), "v1.0.0").verdict).toBe("passed");
  });
  it("CreditStack 95 vs 90: incorrect consumption with no monetary discrepancy", () => {
    const c3 = CREDITSTACK_SCENARIOS.find((s) => s.id === "c3_retry_recovers_70")!;
    const r = executeAppLevel(policyFor(CS("successful_page"), "creditstack", "v1.1.0"), scenario("c3", c3.actions), "v1.1.0");
    expect(r.verdict).toBe("incorrect_consumption_no_monetary_discrepancy");
    expect([r.expected?.units, r.app?.units, r.expected?.charges.totalCents, r.app?.charges?.totalCents]).toEqual([90, 95, 2000, 2000]);
  });
  it("unapproved policies do not execute", () => {
    const p = { ...policyFor(RF("successful_execution"), "reportflow", "v1.0.0"), status: "draft" as const };
    expect(executeAppLevel(p, scenario("x", REPORTFLOW_SCENARIOS[0].actions), "v1.0.0").verdict).toBe("unsupported_policy");
  });
  it("unsupported actions are reported, not treated as zero", () => {
    const r = executeAppLevel(policyFor(RF("successful_execution"), "reportflow", "v1.0.0"), scenario("x", [{ type: "refund_customer" }]), "v1.0.0");
    expect(r.verdict).toBe("scenario_unsupported_on_revision");
  });
});

describe("three-layer reconciliation", () => {
  const receipt = (over: Partial<StripeReceipt>) =>
    sign("stripe_receipt", {
      kind: "stripe_receipt",
      runRef: "r",
      repository: "creditstack",
      revision: "v1.1.0",
      scenarioId: "c3",
      policy: { policyId: "p", version: 1, hash: "h" },
      stripe: { eventName: "e", meterId: "m", meteredPriceId: "pm", fixedPriceId: "pf", customerId: "c", subscriptionId: "s" },
      submissions: [],
      acceptedTotal: 95,
      windowStart: 0,
      submittedAt: "",
      appVerdict: "incorrect_consumption_no_monetary_discrepancy",
      expected: { units: 90, determinate: true, charges: { currency: "usd", fixedFeeCents: 2000, includedUnits: 90, overageUnits: 0, usageCents: 0, totalCents: 2000 } },
      app: { units: 95, charges: { currency: "usd", fixedFeeCents: 2000, includedUnits: 95, overageUnits: 0, usageCents: 0, totalCents: 2000 } },
      ...over,
    } as StripeReceipt);
  const settled = (q: number, amount: number, extra: Partial<StripeStatus> = {}): StripeStatus => ({ status: "settled", confirmedZero: false, aggregate: q, metered: { quantity: q, amount }, fixed: { quantity: 1, amount: 2000 }, checkedAt: "", ...extra });

  it("same invoice, wrong consumption is not a pass", () => expect(reconcileReceipt(receipt({}), settled(95, 0)).outcome).toBe("incorrect_consumption_no_monetary_discrepancy"));
  it("pending Stripe data stays pending", () => expect(reconcileReceipt(receipt({}), { status: "pending", confirmedZero: false, aggregate: 40, checkedAt: "" }).outcome).toBe("pending_stripe_verification"));
  it("missing data is inconclusive, not zero", () => expect(reconcileReceipt(receipt({}), { status: "inconclusive", confirmedZero: false, checkedAt: "", error: "x" }).outcome).toBe("inconclusive"));
  it("Stripe quantity differing from the application is a billing-provider discrepancy", () => expect(reconcileReceipt(receipt({}), settled(94, 0)).outcome).toBe("billing_provider_discrepancy"));
  it("Stripe price differing from the approved price is a billing-provider discrepancy", () =>
    expect(reconcileReceipt(receipt({ appVerdict: "passed", app: { units: 101, charges: { currency: "usd", fixedFeeCents: 2000, includedUnits: 100, overageUnits: 1, usageCents: 20, totalCents: 2020 } }, acceptedTotal: 101 }), settled(101, 25)).outcome).toBe("billing_provider_discrepancy"));
  it("tampered receipts are rejected", () => {
    const r = receipt({});
    expect(() => reconcileReceipt({ ...r, payload: { ...r.payload, appVerdict: "passed" } }, settled(95, 0))).toThrow(SignatureError);
  });
});

describe("regression across revisions", () => {
  it("reports scenarios unsupported on the base revision as such, and classifies changes", () => {
    const policy = policyFor(RF("original_successful_request"), "reportflow", "v1.2.0");
    const backlog = scenario("backlog", [
      { type: "create_customer", customer: "acme", name: "Acme" },
      { type: "submit_report_request", request: "r1", customer: "acme", template: "support-backlog", parameters: { queue: "Tier 1" }, execution: "e1" },
      { type: "start_execution", execution: "e1" },
      { type: "complete_execution", execution: "e1", outcome: "succeeded" },
    ]);
    const replay = scenario("replay", REPORTFLOW_SCENARIOS.find((s) => s.id === "s2_success_then_replay")!.actions);
    const out = runAcrossRevisions(policy, [backlog, replay], "v1.2.0", "v1.2.1");
    expect(out.rows.map((r) => [r.scenarioId, r.change])).toEqual([["backlog", "new_billable_capability"], ["replay", "unchanged_pass"]]);
    expect(out.rows[0].base.verdict).toBe("scenario_unsupported_on_revision");
    expect(out.sourceChanges.map((c) => c.path)).toContain("src/services/report-renderer.ts");
    const fixed = runAcrossRevisions(policy, [replay], "v1.0.0", "v1.2.0");
    expect(fixed.rows[0].change).toBe("resolved");
  });
});

describe("policy compiler loop (scripted TEST DOUBLE; runtime never uses it)", () => {
  const findings = [{ title: "Replays bill again", category: "retries_and_replays", behaviour: "b", sourceReferences: [], evidenceType: "direct_code", scenario: { description: "d", steps: ["s"] }, interpretations: [{ label: "a", description: "a", financialImplication: "$1" }, { label: "b", description: "b", financialImplication: "$2" }], ownerQuestion: "q", instrumentation: { readiness: "observable", observableSignals: [], missingEvidence: [] } }] as never;
  const turn = (args: unknown): Partial<LLMTurnResult> => ({ toolCalls: [{ callId: String(Math.random()), name: "submit_policy", arguments: JSON.stringify(args) }] });
  const provider = (turns: Array<Partial<LLMTurnResult>>): LLMProvider => ({
    name: "scripted-test-double",
    model: "none",
    createSession: () => {
      let i = 0;
      return { provider: "x", model: "none", send: async () => ({ responseId: "r", model: "none", text: "", toolCalls: [], usage: { inputTokens: 1, outputTokens: 1, reasoningTokens: 0, totalTokens: 2, cachedInputTokens: 0 }, status: "completed", ...turns[Math.min(i++, turns.length - 1)] }) };
    },
  });
  const silent = { billableEntity: "x", rules: { ...RF("original_successful_request"), billableUnit: { value: "original_successful_request", provenance: "promise" } }, decisionsApplied: [{ decision: 1, dimensions: [], supported: true, resolvesFindings: [1], note: "" }], unresolved: [] };
  const honest = { billableEntity: "x", rules: RF("original_successful_request"), decisionsApplied: [{ decision: 1, dimensions: ["billableUnit", "duplicateNotifications"], supported: true, resolvesFindings: [1], note: "" }], unresolved: [] };

  it("rejects a silently-resolved dimension, then accepts the corrected proposal", async () => {
    const run = await compilePolicy(
      { promise: "$1 per report", investigation: { runId: "inv", recorded: true, mode: "full", repository: "reportflow", revision: "v1.0.0", findings }, decisions: ["Charge once per original request; replays and duplicate notifications are not billable."] },
      { provider: provider([turn(silent), turn(honest)]) },
    );
    expect(run.result.repairRounds).toBe(1);
    expect(run.draft?.status).toBe("draft");
    expect(run.draft?.rules).toMatchObject({ billableUnit: { value: "original_successful_request", provenance: "decision:1" } });
  });
});
