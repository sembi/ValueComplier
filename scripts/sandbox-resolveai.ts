/**
 * ResolveAI → real Stripe SANDBOX integration suite.
 *
 * Executes benchmark scenarios in ResolveAI (local, deterministic), sends ONLY the usage that
 * ResolveAI's billing module emitted to the dedicated $2 meter (isolated customer per case),
 * waits for aggregation (bounded) and reconciles per scenario:
 *   expected (independent reference evaluator, frozen policy) vs app ledger vs Stripe preview.
 * Usage: npm run sandbox:resolveai [-- --cases v1.2.0.s1_ai_confirmed,v1.1.0.s2_silence_smart_close]
 */
import { getStripe, verifySandboxAccount } from "../lib/stripe/client";
import { ensureResolveAIConfig } from "../lib/stripe/setup";
import { runScenario } from "../lib/stripe/scenario-run";
import { newRunId, writeEvidence } from "../lib/stripe/evidence";
import { executeScenario } from "../lib/runner/execution";
import { reconcile } from "../lib/reconciliation/reconcile";
import { RESOLVEAI_SCENARIOS } from "../tests/benchmarks/resolveai/scenarios";
import { DISCOVERED_SCENARIOS } from "../tests/benchmarks/resolveai/discovered-scenarios";
import { POLICIES, referenceExpectation } from "../tests/benchmarks/resolveai/reference-evaluator";

const POLL = { maxAttempts: Number(process.env.POLL_ATTEMPTS ?? 18), intervalMs: Number(process.env.POLL_INTERVAL_MS ?? 10_000) };
const CONCURRENCY = Number(process.env.SANDBOX_CONCURRENCY ?? 8);
const FROZEN = POLICIES.example_frozen;
const ALTERNATIVES = [POLICIES.assumed_resolution, POLICIES.closure_after_ai_answer];

/** Prioritised cases: all seven on v1.2.0 plus the paired Smart Close baseline on v1.1.0. */
const DEFAULT_CASES = [...RESOLVEAI_SCENARIOS.map((s) => `v1.2.0.${s.id}`), "v1.1.0.s2_silence_smart_close"];
/** Scenarios where the transport additionally redelivers each usage event (same identifier). */
const TRANSPORT_REDELIVERY = new Set(["s7_duplicate_closure_notification"]);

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
  const caseIds = arg("cases") ?? DEFAULT_CASES;
  const cases = caseIds.map((id) => {
    const m = /^(v\d+\.\d+\.\d+)\.(.+)$/.exec(id);
    const scenario = m ? [...RESOLVEAI_SCENARIOS, ...DISCOVERED_SCENARIOS].find((s) => s.id === m[2]) : undefined;
    if (!m || !scenario) throw new Error(`unknown case ${id}`);
    return { caseId: id, ref: m[1], scenario };
  });

  const stripe = getStripe();
  await verifySandboxAccount(stripe);
  const runId = newRunId("rai");
  const config = await ensureResolveAIConfig(stripe);
  console.log(
    `run ${runId} meter=${config.meter.id} (created=${config.meterCreated}) price=${config.price.id} (created=${config.priceCreated}) cases=${cases.length}`,
  );

  const results = await pool(cases, CONCURRENCY, async ({ caseId, ref, scenario: s }) => {
    const trace = executeScenario("resolveai", ref, s.actions);
    if (trace.status !== "completed") throw new Error(`${caseId}: application rejected scenario: ${trace.rejection?.reason}`);
    if (new Set(trace.usage.map((u) => u.customerId)).size > 1) throw new Error(`${caseId}: multi-customer scenarios not supported`);
    const appQuantity = trace.usage.reduce((a, u) => a + u.quantity, 0);

    const events = trace.usage.map((u) => ({ identifier: `rai.${runId}.${ref}.${s.id}.${u.usageKey}`, value: u.quantity }));
    const transportRedelivery = TRANSPORT_REDELIVERY.has(s.id);
    const stripeRun = await runScenario(stripe, {
      runId,
      scenarioId: caseId,
      eventName: config.meter.event_name,
      meterId: config.meter.id,
      subscriptionPriceIds: [config.price.id],
      meteredPriceId: config.price.id,
      events: transportRedelivery ? events.flatMap((e) => [e, e]) : events,
      poll: POLL,
    });

    const settled = stripeRun.summaryPoll.status === "settled";
    const billing = {
      status: settled ? stripeRun.previewPoll.status : stripeRun.summaryPoll.status,
      quantity: settled ? stripeRun.metered.quantity : undefined,
      amount: settled ? stripeRun.metered.amount : undefined,
    };
    const verdicts = Object.fromEntries(
      [FROZEN, ...ALTERNATIVES].map((p) => {
        const expected = referenceExpectation(s.actions, p);
        return [
          p.id,
          {
            expected: { quantity: expected.quantity, amount: expected.amount, undetermined: expected.undetermined },
            ...reconcile({ expected, application: { quantity: appQuantity }, billing }),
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
        closures: trace.events
          .filter((e) => e.type === "conversation.closed")
          .map((e) => ({ id: e.id, actor: e.actor, ...e.attributes, step: e.causedByStep, action: e.causedByAction })),
        reopenings: trace.events.filter((e) => e.type === "issue.reopened").map((e) => ({ id: e.id, ...e.attributes, step: e.causedByStep })),
        ignoredDuplicates: trace.steps.flatMap((st) =>
          st.ledger.filter((l) => l.outcome === "duplicate_ignored").map((l) => ({ step: st.index, ...l })),
        ),
      },
      stripe: {
        customerId: stripeRun.customerId,
        subscriptionId: stripeRun.subscriptionId,
        transportRedelivery,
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

  const file = writeEvidence("resolveai", {
    label: "RECORDED SANDBOX RUN — ResolveAI usage → Stripe $2 meter; invoice PREVIEWS, not finalized invoices",
    runId,
    recordedAt: new Date().toISOString(),
    frozenPolicy: FROZEN,
    alternativePolicies: ALTERNATIVES.map((p) => p.id),
    config: { meter: config.meter.id, eventName: config.meter.event_name, price: config.price.id, unitAmount: config.price.unit_amount },
    poll: POLL,
    results,
  });

  const fmt = (c: number | undefined) => (c === undefined ? "  ?  " : `$${(c / 100).toFixed(2)}`);
  console.log(`\n${"case".padEnd(42)} app agg/prev amount  status   | ${FROZEN.id.padEnd(30)} | ${ALTERNATIVES.map((p) => p.id).join(" | ")}`);
  for (const r of results) {
    const f = r.verdicts[FROZEN.id];
    const subs = r.stripe.submissions.map((x) => (x.outcome === "accepted" ? "A" : "R")).join("");
    console.log(
      `${r.caseId.padEnd(42)} ${String(r.application.quantity).padEnd(3)} ${String(r.stripe.aggregate ?? "?").padStart(3)}/${String(r.stripe.previewQuantity).padEnd(3)} ${fmt(r.stripe.previewAmount)}  ${r.stripe.summaryStatus.padEnd(8)} | exp ${fmt(f.expected.amount)} ${f.outcome.padEnd(20)} | ${ALTERNATIVES.map((p) => r.verdicts[p.id].outcome).join(" | ")}  [submissions ${subs || "-"}]`,
    );
  }
  const v12 = results.filter((r) => r.ref === "v1.2.0" && RESOLVEAI_SCENARIOS.some((s) => s.id === r.scenarioId));
  console.log(
    `\nv1.2.0 Stripe preview total ${fmt(v12.reduce((t, r) => t + (r.stripe.previewAmount ?? 0), 0))}; expected (${FROZEN.id}) ${fmt(v12.reduce((t, r) => t + r.verdicts[FROZEN.id].expected.amount, 0))}`,
  );
  console.log(`evidence: ${file}`);
  if (results.some((r) => r.verdicts[FROZEN.id].outcome === "inconclusive")) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
