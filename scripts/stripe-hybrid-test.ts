/**
 * Real Stripe SANDBOX check of CreditStack pricing:
 *   $20/month licensed fee + graduated metered price (first 100 units $0, then $0.20).
 * One fresh customer per total quantity. Fixed and metered lines are judged separately so
 * the $20 fee is not double counted. Expected values are benchmark constants.
 */
import { getStripe, verifySandboxAccount } from "../lib/stripe/client";
import { ensureHybridConfig } from "../lib/stripe/setup";
import { runScenario } from "../lib/stripe/scenario-run";
import { linesForPrice } from "../lib/stripe/status";
import { judge } from "../lib/stripe/verdict";
import { newRunId, writeEvidence } from "../lib/stripe/evidence";

const POLL = { maxAttempts: Number(process.env.POLL_ATTEMPTS ?? 18), intervalMs: Number(process.env.POLL_INTERVAL_MS ?? 10_000) };

// quantity -> expected overage cents (benchmark table, docs/BUILD_PLAN.md §2 CreditStack)
const CASES: Array<{ quantity: number; overage: number }> = [
  { quantity: 90, overage: 0 },
  { quantity: 95, overage: 0 },
  { quantity: 100, overage: 0 },
  { quantity: 101, overage: 20 },
  { quantity: 110, overage: 200 },
  { quantity: 115, overage: 300 },
];
const FIXED_FEE = 2000;

async function main() {
  const stripe = getStripe();
  await verifySandboxAccount(stripe);
  const runId = newRunId("hybrid");
  const config = await ensureHybridConfig(stripe);
  console.log(`run ${runId} meter=${config.meter.id} fixed=${config.fixedPrice.id} overage=${config.overagePrice.id}`);

  const results = await Promise.all(
    CASES.map(async (c) => {
      const scenarioId = `units_${c.quantity}`;
      const ev = await runScenario(stripe, {
        runId,
        scenarioId,
        eventName: config.meter.event_name,
        meterId: config.meter.id,
        subscriptionPriceIds: [config.fixedPrice.id, config.overagePrice.id],
        meteredPriceId: config.overagePrice.id,
        events: [{ identifier: `${runId}-${scenarioId}`, value: c.quantity }],
        poll: POLL,
      });
      const metered = judge(
        { quantity: c.quantity, amount: c.overage },
        {
          summaryStatus: ev.summaryPoll.status,
          previewStatus: ev.previewPoll.status,
          meterAggregate: ev.summaryPoll.total,
          previewQuantity: ev.metered.quantity,
          previewAmount: ev.metered.amount,
        },
      );
      const fixed = ev.preview ? linesForPrice(ev.preview, config.fixedPrice.id) : undefined;
      const reasons = [...metered.reasons];
      let verdict = metered.verdict;
      if (verdict !== "inconclusive") {
        if (!fixed || fixed.amount !== FIXED_FEE || fixed.quantity !== 1) {
          reasons.push(`fixed line amount=${fixed?.amount} qty=${fixed?.quantity}, expected ${FIXED_FEE} x1`);
          verdict = "fail";
        }
      }
      const expectedTotal = FIXED_FEE + c.overage;
      return {
        scenarioId,
        expected: { quantity: c.quantity, overage: c.overage, fixed: FIXED_FEE, total: expectedTotal },
        observed: { meteredQuantity: ev.metered.quantity, meteredAmount: ev.metered.amount, fixedAmount: fixed?.amount, previewTotal: ev.preview?.total },
        verdict,
        reasons,
        evidence: ev,
      };
    }),
  );

  const file = writeEvidence("hybrid", {
    label: "RECORDED SANDBOX RUN — invoice previews, not finalized invoices",
    runId,
    recordedAt: new Date().toISOString(),
    config: {
      meter: { id: config.meter.id, event_name: config.meter.event_name },
      fixedPrice: { id: config.fixedPrice.id, unit_amount: config.fixedPrice.unit_amount },
      overagePrice: { id: config.overagePrice.id, tiers_mode: config.overagePrice.tiers_mode, tiers: config.overagePrice.tiers },
    },
    poll: POLL,
    results,
  });
  for (const r of results) {
    console.log(
      `${r.verdict.toUpperCase().padEnd(12)} ${r.scenarioId.padEnd(10)} metered qty=${r.observed.meteredQuantity} amt=${r.observed.meteredAmount} fixed=${r.observed.fixedAmount} previewTotal=${r.observed.previewTotal} expectedTotal=${r.expected.total} ${r.reasons.join("; ")}`,
    );
  }
  console.log(`evidence: ${file}`);
  if (results.some((r) => r.verdict !== "pass")) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
