import { describe, expect, it } from "vitest";
import { executeScenario } from "@/lib/runner/execution";
import { reconcile } from "@/lib/reconciliation/reconcile";
import { buildManifest } from "@/lib/repository/manifest";
import { CREDITSTACK_SCENARIOS, PAIRED_AUTO_RETRY } from "./scenarios";
import { PLATFORM_FACTS, invoiceCents, referenceExpectation, type CreditPolicy } from "./reference-evaluator";

const REFS = ["v1.0.0", "v1.1.0", "v1.2.0"] as const;
type SID = (typeof CREDITSTACK_SCENARIOS)[number]["id"];

/** Hand-entered from the Phase 2C brief (units). */
const BRIEF = {
  successful_pages: { c1_all_success: 110, c2_retry_recovers: 110, c3_retry_recovers_70: 90, c4_boundary_99: 100, c5_boundary_100: 101, c6_unrecovered_failures: 105, c7_duplicate_notification: 110, c8_identical_content: 110 },
  all_attempts: { c1_all_success: 110, c2_retry_recovers: 115, c3_retry_recovers_70: 95, c4_boundary_99: 100, c5_boundary_100: 101, c6_unrecovered_failures: 110, c7_duplicate_notification: 110, c8_identical_content: 110 },
} as Record<CreditPolicy, Record<string, number>>;
const BRIEF_INVOICE: Record<string, [number, number]> = {
  // [expected under successful_pages, attempt-metered]
  c1_all_success: [2200, 2200],
  c2_retry_recovers: [2200, 2300],
  c3_retry_recovers_70: [2000, 2000],
  c4_boundary_99: [2000, 2000],
  c5_boundary_100: [2020, 2020],
  c6_unrecovered_failures: [2100, 2200],
};
/** Units each revision emits (documented behaviour). */
const REVISION_UNITS: Record<string, Record<string, number>> = {
  "v1.0.0": { ...BRIEF.all_attempts },
  "v1.1.0": { ...BRIEF.all_attempts },
  "v1.2.0": { ...BRIEF.successful_pages },
};

const run = (ref: string, actions: unknown[]) => {
  const t = executeScenario("creditstack", ref, actions);
  expect(t.status, JSON.stringify(t.rejection)).toBe("completed");
  return t;
};
const units = (ref: string, actions: unknown[]) => run(ref, actions).usage.reduce((a, u) => a + u.quantity, 0);

describe("reference evaluator agrees with the brief's table", () => {
  for (const policy of ["successful_pages", "all_attempts"] as CreditPolicy[])
    for (const s of CREDITSTACK_SCENARIOS)
      for (const ref of REFS)
        it(`${policy} / ${s.id} / ${ref}`, () => expect(referenceExpectation(s.actions, policy, PLATFORM_FACTS[ref]).units).toBe(BRIEF[policy][s.id]));

  it("invoice amounts (fixed fee + graduated overage) match the brief", () => {
    for (const [id, [exp, att]] of Object.entries(BRIEF_INVOICE)) {
      expect(invoiceCents(BRIEF.successful_pages[id]), id).toBe(exp);
      expect(invoiceCents(BRIEF.all_attempts[id]), id).toBe(att);
    }
  });
});

describe("every revision executes every scenario and emits its documented usage", () => {
  for (const ref of REFS)
    for (const s of CREDITSTACK_SCENARIOS) it(`${ref} / ${s.id}`, () => expect(units(ref, s.actions)).toBe(REVISION_UNITS[ref][s.id as SID]));
});

const matrix = (ref: string, policy: CreditPolicy) =>
  Object.fromEntries(
    CREDITSTACK_SCENARIOS.map((s) => {
      const e = referenceExpectation(s.actions, policy, PLATFORM_FACTS[ref]);
      return [s.id, reconcile({ expected: { quantity: e.units, amount: e.overage }, application: { quantity: units(ref, s.actions) } }).outcome];
    }),
  );
const ALL_MATCH = Object.fromEntries(CREDITSTACK_SCENARIOS.map((s) => [s.id, "match"]));

describe("commercial policy changes the verdicts", () => {
  it("successful-pages policy: attempt-metered revisions over-consume on retries and failures", () => {
    const over = { c2_retry_recovers: "overbilling", c3_retry_recovers_70: "overbilling", c6_unrecovered_failures: "overbilling" };
    expect(matrix("v1.0.0", "successful_pages")).toEqual({ ...ALL_MATCH, ...over });
    expect(matrix("v1.1.0", "successful_pages")).toEqual({ ...ALL_MATCH, ...over });
    expect(matrix("v1.2.0", "successful_pages")).toEqual(ALL_MATCH);
  });

  it("all-attempts policy: attempt-metered revisions match; per-page metering under-consumes", () => {
    expect(matrix("v1.0.0", "all_attempts")).toEqual(ALL_MATCH);
    expect(matrix("v1.1.0", "all_attempts")).toEqual(ALL_MATCH);
    expect(matrix("v1.2.0", "all_attempts")).toEqual({ ...ALL_MATCH, c2_retry_recovers: "underbilling", c3_retry_recovers_70: "underbilling", c6_unrecovered_failures: "underbilling" });
  });

  it("c3: 95 vs 90 credits — the invoice is identical ($20.00) but consumption is wrong under successful pages", () => {
    const s = CREDITSTACK_SCENARIOS.find((x) => x.id === "c3_retry_recovers_70")!;
    const e = referenceExpectation(s.actions, "successful_pages", PLATFORM_FACTS["v1.1.0"]);
    const actual = units("v1.1.0", s.actions);
    expect([e.units, actual]).toEqual([90, 95]);
    expect([invoiceCents(e.units), invoiceCents(actual)]).toEqual([2000, 2000]);
    expect(reconcile({ expected: { quantity: e.units, amount: e.overage }, application: { quantity: actual }, billing: { status: "settled", quantity: actual, amount: 0 } }).outcome).toBe("overbilling");
  });
});

describe("paired automatic-retry regression (same customer request, no manual retry)", () => {
  const { actions, baseRef, headRef } = PAIRED_AUTO_RETRY;

  it("v1.0.0 emits 110, v1.1.0 emits 115: automatic retries add five attempts", () => {
    expect(units(baseRef, actions)).toBe(110);
    expect(units(headRef, actions)).toBe(115);
    const triggers = (ref: string) => run(ref, actions).events.map((e) => e.attributes.trigger);
    expect(triggers(headRef).filter((t) => t === "automatic_retry")).toHaveLength(5);
    expect(triggers(baseRef).filter((t) => t === "automatic_retry")).toHaveLength(0);
  });

  it("expectations: successful pages 105 → 110 (pages now recovered); attempts 110 → 115", () => {
    expect(referenceExpectation(actions, "successful_pages", PLATFORM_FACTS[baseRef]).units).toBe(105);
    expect(referenceExpectation(actions, "successful_pages", PLATFORM_FACTS[headRef]).units).toBe(110);
    expect(referenceExpectation(actions, "all_attempts", PLATFORM_FACTS[baseRef]).units).toBe(110);
    expect(referenceExpectation(actions, "all_attempts", PLATFORM_FACTS[headRef]).units).toBe(115);
  });

  it("the automatic retries are attributed to the platform and caused by process_document", () => {
    const t = run(headRef, actions);
    const auto = t.events.filter((e) => e.attributes.trigger === "automatic_retry");
    expect(auto.every((e) => e.actor === "system:automatic_retry" && e.causedByAction === "process_document")).toBe(true);
  });

  it("billing implementation is byte-identical between v1.0.0 and v1.1.0", () => {
    const repo = buildManifest().repositories.find((r) => r.id === "creditstack")!;
    const files = (ref: string) => new Map(repo.revisions.find((r) => r.ref === ref)!.files.map((f) => [f.path, f.sha256]));
    const a = files(baseRef);
    const b = files(headRef);
    const billing = [...a.keys()].filter((p) => p.startsWith("src/billing/"));
    expect(billing.length).toBe(3);
    for (const p of billing) expect(b.get(p), p).toBe(a.get(p));
  });
});

describe("duplicate notifications and identical content", () => {
  for (const ref of REFS)
    it(`${ref}: redeliveries are ignored duplicates, never attempts`, () => {
      const s = CREDITSTACK_SCENARIOS.find((x) => x.id === "c7_duplicate_notification")!;
      const t = run(ref, s.actions);
      const redeliveries = t.steps.filter((st) => (st.action as { type: string }).type === "redeliver_notification");
      for (const st of redeliveries) {
        expect(st.notifications.map((n) => n.deliveryAttempt)).toEqual([2]);
        expect(st.events).toEqual([]);
        expect(st.usage).toEqual([]);
        expect(st.ledger.map((l) => l.outcome)).toEqual(["duplicate_ignored"]);
      }
    });

  it("identical page content in independent documents yields distinct pages with equal content hashes", () => {
    const s = CREDITSTACK_SCENARIOS.find((x) => x.id === "c8_identical_content")!;
    const state = run("v1.2.0", s.actions).finalState as { pages: Array<{ id: string; documentId: string; pageNumber: number; contentHash: string }> };
    const a = state.pages.filter((p) => p.documentId === "doc_0002");
    const b = state.pages.filter((p) => p.documentId === "doc_0003");
    expect(a.map((p) => p.contentHash)).toEqual(b.map((p) => p.contentHash));
    expect(new Set([...a, ...b].map((p) => p.id)).size).toBe(20);
  });
});

describe("invalid sequences are rejected", () => {
  const base = [{ type: "create_customer", customer: "acme", name: "Acme" }, { type: "upload_document", document: "d", customer: "acme", name: "a.pdf", pages: 2 }];
  it.each([
    ["process twice", [...base, { type: "process_document", document: "d" }, { type: "process_document", document: "d" }], "conflict"],
    ["retry a processed page", [...base, { type: "process_document", document: "d" }, { type: "retry_page", document: "d", page: 1 }], "conflict"],
    ["retry before processing", [...base, { type: "retry_failed_pages", document: "d" }], "conflict"],
    ["redeliver before processing", [...base, { type: "redeliver_notification", document: "d", page: 1 }], "not_found"],
    ["page out of range", [...base, { type: "process_document", document: "d" }, { type: "retry_page", document: "d", page: 9 }], "not_found"],
    ["failure on missing page", [base[0], { type: "upload_document", document: "d", customer: "acme", name: "a.pdf", pages: 2, simulatedFailures: [{ page: 5, reason: "ocr_timeout" }] }], "validation_failed"],
  ])("%s", (_n, actions, code) => {
    for (const ref of REFS) {
      const t = executeScenario("creditstack", ref, actions);
      expect(t.status, ref).toBe("rejected");
      expect(t.steps.at(-1)?.error?.code, ref).toBe(code);
    }
  });

  it("billing periods roll over after 30 days and usage is attributed to the open period", () => {
    const t = run("v1.2.0", [...base, { type: "process_document", document: "d" }, { type: "advance_clock", hours: 721 }, { type: "upload_document", document: "e", customer: "acme", name: "b.pdf", pages: 1 }, { type: "process_document", document: "e" }]);
    const periods = new Set(t.usage.map((u) => u.related.periodId));
    expect(periods.size).toBe(2);
    expect(t.steps.at(-1)?.facts?.creditsConsumedThisPeriod).toBe(1);
  });
});
