/**
 * CreditStack → real Stripe SANDBOX integration suite.
 *
 * Executes benchmark scenarios in CreditStack (local, deterministic), then sends the application's
 * OWN credit consumption — total raw units including prior usage in the period — to the Phase 1
 * hybrid configuration ($20 licensed fee + graduated metered price: 100 units at $0, then $0.20).
 * Stripe computes the overage; we never send an overage quantity or an amount.
 *
 * Events: one meter event per runner step that emitted usage, value = the units that step emitted,
 * identifier = stable hash of that step's usage keys (namespaced by run/ref/scenario).
 * Reconciliation per case: expected (independent evaluator, approved policy) vs app ledger vs
 * Stripe aggregate and summed tier lines (metered) — fixed fee judged separately.
 * Usage: npm run sandbox:creditstack [-- --cases v1.1.0.c3_retry_recovers_70,...]
 */
import crypto from "node:crypto";
import { getStripe, verifySandboxAccount } from "../lib/stripe/client";
import { ensureHybridConfig } from "../lib/stripe/setup";
import { runScenario } from "../lib/stripe/scenario-run";
import { linesForPrice } from "../lib/stripe/status";
import { newRunId, writeEvidence } from "../lib/stripe/evidence";
import { executeScenario } from "../lib/runner/execution";
import { reconcile } from "../lib/reconciliation/reconcile";
import { CREDITSTACK_SCENARIOS, PAIRED_AUTO_RETRY } from "../tests/benchmarks/creditstack/scenarios";
import { PLATFORM_FACTS, FIXED_FEE_CENTS, invoiceCents, referenceExpectation, type CreditPolicy } from "../tests/benchmarks/creditstack/reference-evaluator";

const POLL = { maxAttempts: Number(process.env.POLL_ATTEMPTS ?? 18), intervalMs: Number(process.env.POLL_INTERVAL_MS ?? 10_000) };
const CONCURRENCY = Number(process.env.SANDBOX_CONCURRENCY ?? 6);
const APPROVED: CreditPolicy = "successful_pages";
const ALTERNATIVE: CreditPolicy = "all_attempts";

const SCENARIOS = [...CREDITSTACK_SCENARIOS, { id: PAIRED_AUTO_RETRY.id, title: "Paired: automatic retries, no manual retry", actions: PAIRED_AUTO_RETRY.actions }];
const DEFAULT_CASES = [
  ...["c1_all_success", "c2_retry_recovers", "c3_retry_recovers_70", "c4_boundary_99", "c5_boundary_100", "c6_unrecovered_failures"].map((s) => `v1.1.0.${s}`),
  "v1.2.0.c2_retry_recovers",
  "v1.2.0.c3_retry_recovers_70",
  "v1.2.0.c5_boundary_100",
  `v1.0.0.${PAIRED_AUTO_RETRY.id}`,
  `v1.1.0.${PAIRED_AUTO_RETRY.id}`,
];

function arg(name: string): string[] | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1]?.split(",") : undefined;
}

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

async function main() {
  const cases = (arg("cases") ?? DEFAULT_CASES).map((id) => {
    const m = /^(v\d+\.\d+\.\d+)\.(.+)$/.exec(id);
    const scenario = m ? SCENARIOS.find((s) => s.id === m[2]) : undefined;
    if (!m || !scenario) throw new Error(`unknown case ${id}`);
    return { caseId: id, ref: m[1], scenario };
  });

  const stripe = getStripe();
  await verifySandboxAccount(stripe);
  const runId = newRunId("cs");
  const config = await ensureHybridConfig(stripe);
  console.log(`run ${runId} meter=${config.meter.id} fixed=${config.fixedPrice.id} graduated=${config.overagePrice.id} cases=${cases.length}`);

  const results = await pool(cases, CONCURRENCY, async ({ caseId, ref, scenario: s }) => {
    const trace = executeScenario("creditstack", ref, s.actions);
    if (trace.status !== "completed") throw new Error(`${caseId}: application rejected scenario: ${trace.rejection?.reason}`);
    const appUnits = trace.usage.reduce((a, u) => a + u.quantity, 0);

    // One event per step that emitted usage; value = units; identifier = hash of the step's usage keys.
    const byStep = new Map<number, string[]>();
    for (const u of trace.usage) byStep.set(u.causedByStep, [...(byStep.get(u.causedByStep) ?? []), u.usageKey]);
    const events = [...byStep.entries()].map(([step, keys]) => ({
      identifier: `cs.${runId}.${ref}.${s.id}.s${step}.${crypto.createHash("sha256").update(keys.join("|")).digest("hex").slice(0, 16)}`,
      value: keys.length,
      step,
      firstKey: keys[0],
      lastKey: keys[keys.length - 1],
    }));

    const stripeRun = await runScenario(stripe, {
      runId,
      scenarioId: caseId,
      eventName: config.meter.event_name,
      meterId: config.meter.id,
      subscriptionPriceIds: [config.fixedPrice.id, config.overagePrice.id],
      meteredPriceId: config.overagePrice.id,
      events: events.map((e) => ({ identifier: e.identifier, value: e.value })),
      poll: POLL,
    });

    const settled = stripeRun.summaryPoll.status === "settled";
    const fixed = stripeRun.preview ? linesForPrice(stripeRun.preview, config.fixedPrice.id) : undefined;
    const billing = {
      status: settled ? stripeRun.previewPoll.status : stripeRun.summaryPoll.status,
      quantity: settled ? stripeRun.metered.quantity : undefined,
      amount: settled ? stripeRun.metered.amount : undefined,
    };
    const verdicts = Object.fromEntries(
      [APPROVED, ALTERNATIVE].map((policy) => {
        const e = referenceExpectation(s.actions, policy, PLATFORM_FACTS[ref]);
        const r = reconcile({ expected: { quantity: e.units, amount: e.overage }, application: { quantity: appUnits }, billing });
        const stripeInvoice = billing.amount === undefined || !fixed ? undefined : FIXED_FEE_CENTS === fixed.amount ? fixed.amount + billing.amount : undefined;
        return [
          policy,
          {
            expected: { units: e.units, overage: e.overage, invoice: e.invoice },
            ...r,
            usageMatches: billing.quantity === e.units,
            invoiceMatches: stripeInvoice === invoiceCents(e.units),
            stripeInvoice,
          },
        ];
      }),
    );
    return {
      caseId,
      ref,
      scenarioId: s.id,
      title: s.title,
      application: {
        units: appUnits,
        usageRecords: trace.usage.length,
        attempts: trace.events.length,
        automaticRetries: trace.events.filter((e) => e.attributes.trigger === "automatic_retry").length,
        manualRetries: trace.events.filter((e) => e.attributes.trigger === "manual_retry").length,
        ignoredDuplicates: trace.steps.reduce((n, st) => n + st.ledger.filter((l) => l.outcome === "duplicate_ignored").length, 0),
        periods: [...new Set(trace.usage.map((u) => u.related.periodId))],
      },
      meterEvents: events,
      stripe: {
        customerId: stripeRun.customerId,
        subscriptionId: stripeRun.subscriptionId,
        submissions: stripeRun.submissions,
        aggregate: stripeRun.summaryPoll.total,
        summaryStatus: stripeRun.summaryPoll.status,
        summaryElapsedMs: stripeRun.summaryPoll.elapsedMs,
        previewStatus: stripeRun.previewPoll.status,
        meteredQuantity: stripeRun.metered.quantity,
        meteredAmount: stripeRun.metered.amount,
        fixedAmount: fixed?.amount,
        fixedPeriod: fixed?.lines[0] ? { start: fixed.lines[0].periodStart, end: fixed.lines[0].periodEnd } : undefined,
        previewTotal: stripeRun.preview?.total,
        previewLines: stripeRun.preview?.lines,
      },
      verdicts,
    };
  });

  const file = writeEvidence("creditstack", {
    label: "RECORDED SANDBOX RUN — CreditStack credit consumption → Stripe $20 + graduated meter; invoice PREVIEWS, not finalized invoices",
    runId,
    recordedAt: new Date().toISOString(),
    approvedPolicy: APPROVED,
    alternativePolicy: ALTERNATIVE,
    config: { meter: config.meter.id, fixedPrice: config.fixedPrice.id, graduatedPrice: config.overagePrice.id, tiers: config.overagePrice.tiers },
    poll: POLL,
    results,
  });

  const $ = (c: number | undefined) => (c === undefined ? "  ?   " : `$${(c / 100).toFixed(2)}`);
  console.log(`\n${"case".padEnd(36)} app  stripe  metered  invoice | exp(${APPROVED}) units invoice  usage   invoice  verdict              | ${ALTERNATIVE}`);
  for (const r of results) {
    const v = r.verdicts[APPROVED];
    const alt = r.verdicts[ALTERNATIVE];
    console.log(
      `${r.caseId.padEnd(36)} ${String(r.application.units).padEnd(4)} ${String(r.stripe.aggregate ?? "?").padStart(4)}/${String(r.stripe.meteredQuantity).padEnd(4)} ${$(r.stripe.meteredAmount)} ${$(v.stripeInvoice)} | ${String(v.expected.units).padStart(4)}  ${$(v.expected.invoice)}  ${v.usageMatches ? "ok   " : "WRONG"}   ${v.invoiceMatches ? "ok   " : "WRONG"}    ${v.outcome.padEnd(20)} | ${alt.outcome}`,
    );
  }
  console.log(`evidence: ${file}`);
  if (results.some((r) => r.verdicts[APPROVED].outcome === "inconclusive")) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
