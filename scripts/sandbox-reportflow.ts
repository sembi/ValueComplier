/**
 * ReportFlow → real Stripe SANDBOX integration suite (financial verification).
 *
 * For each revision × benchmark scenario:
 *   1. execute the scenario in ReportFlow (deterministic, local)
 *   2. take the usage records ReportFlow's own billing module emitted
 *   3. send them to the existing $1/unit meter for an isolated Stripe customer
 *   4. wait for aggregation (bounded) and read the invoice PREVIEW
 *   5. reconcile expected (independent reference, frozen policy) vs app ledger vs Stripe
 *
 * The app/runner never receive expected values; Stripe never receives them either.
 * Usage: npm run sandbox:reportflow [-- --refs v1.0.0,v1.1.0 --scenarios s2_success_then_replay]
 */
import { getStripe, verifySandboxAccount } from "../lib/stripe/client";
import { ensureSmokeConfig } from "../lib/stripe/setup";
import { runScenario } from "../lib/stripe/scenario-run";
import { newRunId, writeEvidence } from "../lib/stripe/evidence";
import { executeScenario } from "../lib/runner/execution";
import { listRevisions } from "../lib/runner/registry";
import { reconcile } from "../lib/reconciliation/reconcile";
import { REPORTFLOW_SCENARIOS } from "../tests/benchmarks/reportflow/scenarios";
import { referenceExpectation, type ReportFlowPolicy } from "../tests/benchmarks/reportflow/reference-evaluator";

const POLL = { maxAttempts: Number(process.env.POLL_ATTEMPTS ?? 18), intervalMs: Number(process.env.POLL_INTERVAL_MS ?? 10_000) };
const CONCURRENCY = Number(process.env.SANDBOX_CONCURRENCY ?? 6);
const FROZEN_POLICY: ReportFlowPolicy = "per_successful_request";
const ALT_POLICY: ReportFlowPolicy = "per_successful_execution";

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
  const refs = arg("refs") ?? listRevisions("reportflow").map((r) => r.ref);
  const scenarioIds = arg("scenarios") ?? REPORTFLOW_SCENARIOS.map((s) => s.id);
  const scenarios = REPORTFLOW_SCENARIOS.filter((s) => scenarioIds.includes(s.id));

  const stripe = getStripe();
  await verifySandboxAccount(stripe);
  const runId = newRunId("rf");
  const config = await ensureSmokeConfig(stripe); // existing $1/unit meter + price
  console.log(`run ${runId} meter=${config.meter.id} price=${config.price.id} cases=${refs.length * scenarios.length}`);

  const cases = refs.flatMap((ref) => scenarios.map((s) => ({ ref, s })));
  const results = await pool(cases, CONCURRENCY, async ({ ref, s }) => {
    const caseId = `${ref}.${s.id}`;
    const trace = executeScenario("reportflow", ref, s.actions);
    if (trace.status !== "completed") throw new Error(`${caseId}: application rejected scenario: ${trace.rejection?.reason}`);
    const appCustomers = new Set(trace.usage.map((u) => u.customerId));
    if (appCustomers.size > 1) throw new Error(`${caseId}: multi-customer scenarios are not supported by this suite yet`);
    const appQuantity = trace.usage.reduce((a, u) => a + u.quantity, 0);

    const stripeRun = await runScenario(stripe, {
      runId,
      scenarioId: caseId,
      eventName: config.meter.event_name,
      meterId: config.meter.id,
      subscriptionPriceIds: [config.price.id],
      meteredPriceId: config.price.id,
      // Stable, namespaced identifiers derived from the app's own idempotency key.
      events: trace.usage.map((u) => ({ identifier: `rf.${runId}.${ref}.${s.id}.${u.usageKey}`, value: u.quantity })),
      poll: POLL,
    });

    const settled = stripeRun.summaryPoll.status === "settled";
    const billing = {
      status: settled ? stripeRun.previewPoll.status : stripeRun.summaryPoll.status,
      quantity: settled ? stripeRun.metered.quantity : undefined,
      amount: settled ? stripeRun.metered.amount : undefined,
    };
    const verdicts = Object.fromEntries(
      [FROZEN_POLICY, ALT_POLICY].map((policy) => {
        const expected = referenceExpectation(s.actions, policy);
        return [policy, { expected, ...reconcile({ expected, application: { quantity: appQuantity }, billing }) }];
      }),
    );
    return {
      caseId,
      ref,
      scenarioId: s.id,
      application: {
        quantity: appQuantity,
        usage: trace.usage.map((u) => ({
          usageId: u.usageId,
          usageKey: u.usageKey,
          quantity: u.quantity,
          source: u.source,
          related: u.related,
          occurredAtSimulated: u.occurredAt,
          causedByStep: u.causedByStep,
          causedByAction: u.causedByAction,
        })),
        ignoredDuplicates: trace.steps.flatMap((st) =>
          st.ledger.filter((l) => l.outcome === "duplicate_ignored").map((l) => ({ step: st.index, ...l })),
        ),
        deliveries: trace.steps.flatMap((st) => st.notifications.map((n) => ({ step: st.index, ...n }))),
      },
      stripe: {
        customerId: stripeRun.customerId,
        subscriptionId: stripeRun.subscriptionId,
        submissions: stripeRun.submissions,
        aggregate: stripeRun.summaryPoll.total,
        summaryStatus: stripeRun.summaryPoll.status,
        summaryElapsedMs: stripeRun.summaryPoll.elapsedMs,
        previewStatus: stripeRun.previewPoll.status,
        previewQuantity: stripeRun.metered.quantity,
        previewAmount: stripeRun.metered.amount,
        previewLines: stripeRun.preview?.lines,
        previewRequestId: stripeRun.preview?.stripeRequestId,
      },
      verdicts,
    };
  });

  const file = writeEvidence("reportflow", {
    label: "RECORDED SANDBOX RUN — ReportFlow usage → Stripe meter; invoice PREVIEWS, not finalized invoices",
    runId,
    recordedAt: new Date().toISOString(),
    frozenPolicy: FROZEN_POLICY,
    alternativePolicy: ALT_POLICY,
    config: { meter: config.meter.id, eventName: config.meter.event_name, price: config.price.id, unitAmount: config.price.unit_amount },
    poll: POLL,
    results,
  });

  const fmt = (c: number | undefined) => (c === undefined ? "  ?  " : `$${(c / 100).toFixed(2)}`);
  console.log(`\n${"case".padEnd(34)} app agg/prev amount  status   | ${FROZEN_POLICY.padEnd(34)} | ${ALT_POLICY}`);
  for (const r of results) {
    const f = r.verdicts[FROZEN_POLICY];
    const a = r.verdicts[ALT_POLICY];
    console.log(
      `${r.caseId.padEnd(34)} ${String(r.application.quantity).padEnd(3)} ${String(r.stripe.aggregate ?? "?").padStart(3)}/${String(r.stripe.previewQuantity).padEnd(4)} ${fmt(r.stripe.previewAmount)}  ${r.stripe.summaryStatus.padEnd(8)} | exp ${fmt(f.expected.amount)} ${f.outcome.padEnd(20)} | exp ${fmt(a.expected.amount)} ${a.outcome}`,
    );
  }
  const totals = refs.map((ref) => {
    const rs = results.filter((r) => r.ref === ref);
    return `${ref} ${fmt(rs.reduce((t, r) => t + (r.stripe.previewAmount ?? 0), 0))}`;
  });
  const expTotal = scenarios.reduce((t, s) => t + referenceExpectation(s.actions, FROZEN_POLICY).amount, 0);
  console.log(`\nStripe preview totals: ${totals.join(", ")}; expected (${FROZEN_POLICY}) ${fmt(expTotal)}`);
  console.log(`evidence: ${file}`);
  if (results.some((r) => r.verdicts[FROZEN_POLICY].outcome === "inconclusive")) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
