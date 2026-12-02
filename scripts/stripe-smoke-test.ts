/**
 * Real Stripe SANDBOX smoke test: $1/unit sum meter.
 *   A two_distinct : two events, distinct identifiers   -> expect qty 2, $2.00
 *   B duplicate    : same identifier delivered twice    -> expect qty 1, $1.00
 *   C zero         : no events                          -> expect qty 0, $0.00
 * Expected values are benchmark constants from docs/BUILD_PLAN.md; they are never sent to Stripe.
 */
import { getStripe, verifySandboxAccount } from "../lib/stripe/client";
import { ensureSmokeConfig } from "../lib/stripe/setup";
import { runScenario } from "../lib/stripe/scenario-run";
import { judge } from "../lib/stripe/verdict";
import { newRunId, writeEvidence } from "../lib/stripe/evidence";

const POLL = { maxAttempts: Number(process.env.POLL_ATTEMPTS ?? 18), intervalMs: Number(process.env.POLL_INTERVAL_MS ?? 10_000) };

async function main() {
  const stripe = getStripe();
  await verifySandboxAccount(stripe);
  const runId = newRunId("smoke");
  const config = await ensureSmokeConfig(stripe);
  console.log(`run ${runId} meter=${config.meter.id} price=${config.price.id}`);

  const scenarios = [
    { id: "two_distinct", events: [{ identifier: `${runId}-a1`, value: 1 }, { identifier: `${runId}-a2`, value: 1 }], expected: { quantity: 2, amount: 200 } },
    { id: "duplicate_delivery", events: [{ identifier: `${runId}-b1`, value: 1 }, { identifier: `${runId}-b1`, value: 1 }], expected: { quantity: 1, amount: 100 } },
    { id: "zero_usage", events: [], expected: { quantity: 0, amount: 0 } },
  ];

  const results = await Promise.all(
    scenarios.map(async (s) => {
      const ev = await runScenario(stripe, {
        runId,
        scenarioId: s.id,
        eventName: config.meter.event_name,
        meterId: config.meter.id,
        subscriptionPriceIds: [config.price.id],
        meteredPriceId: config.price.id,
        events: s.events,
        poll: POLL,
      });
      const v = judge(s.expected, {
        summaryStatus: ev.summaryPoll.status,
        previewStatus: ev.previewPoll.status,
        meterAggregate: ev.summaryPoll.total,
        previewQuantity: ev.metered.quantity,
        previewAmount: ev.metered.amount,
      });
      return { ...s, evidence: ev, ...v };
    }),
  );

  const file = writeEvidence("smoke", {
    label: "RECORDED SANDBOX RUN — invoice previews, not finalized invoices",
    runId,
    recordedAt: new Date().toISOString(),
    stripeApiVersion: (stripe as unknown as { getApiField?: (k: string) => string }).getApiField?.("version") ?? "sdk-default",
    config: {
      meter: { id: config.meter.id, event_name: config.meter.event_name, created: config.meterCreated },
      price: { id: config.price.id, unit_amount: config.price.unit_amount, created: config.priceCreated },
    },
    poll: POLL,
    results,
  });

  for (const r of results) {
    const e = r.evidence;
    console.log(
      `${r.verdict.toUpperCase().padEnd(12)} ${r.id.padEnd(20)} submissions=[${e.submissions.map((x) => x.outcome + (x.error ? `:${x.error.code ?? x.error.message}` : "")).join(", ")}] ` +
        `aggregate=${e.summaryPoll.total} (${e.summaryPoll.status}, ${e.summaryPoll.elapsedMs}ms) preview qty=${e.metered.quantity} amount=${e.metered.amount} (${e.previewPoll.status}) ${r.reasons.join("; ")}`,
    );
  }
  console.log(`evidence: ${file}`);
  if (results.some((r) => r.verdict !== "pass")) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
