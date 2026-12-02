/**
 * Attempt a GENUINE subscription-generated invoice (not a preview) using a Stripe test clock.
 * CreditStack config, 110 units -> expect cycle invoice metered qty 110 / $2.00 and fixed $20.00.
 * Usage is submitted at real "now" (== clock frozen_time), aggregation is awaited BEFORE advancing.
 */
import { getStripe, verifySandboxAccount, assertTestMode } from "../lib/stripe/client";
import { ensureHybridConfig } from "../lib/stripe/setup";
import { submitMeterEvent } from "../lib/stripe/adapter";
import { meterSummaryTotal, pollBounded } from "../lib/stripe/status";
import { newRunId, writeEvidence } from "../lib/stripe/evidence";
import type Stripe from "stripe";

const UNITS = 110;
const POLL = { maxAttempts: 30, intervalMs: 10_000 };

async function advance(stripe: Stripe, clockId: string, to: number) {
  await stripe.testHelpers.testClocks.advance(clockId, { frozen_time: to });
  return pollBounded(() => stripe.testHelpers.testClocks.retrieve(clockId), (c) => c.status === "ready", POLL);
}

async function main() {
  const stripe = getStripe();
  await verifySandboxAccount(stripe);
  const runId = newRunId("clock");
  const cfg = await ensureHybridConfig(stripe);
  const now = Math.floor(Date.now() / 1000);
  const clock = assertTestMode(await stripe.testHelpers.testClocks.create({ frozen_time: now, name: runId }));
  const customer = assertTestMode(
    await stripe.customers.create({
      name: "vc clock",
      email: `vc-${runId}@example.com`.replace(/_/g, "-"),
      test_clock: clock.id,
      metadata: { vc_run: runId, vc_synthetic: "true" },
    }),
  );
  const sub = assertTestMode(
    await stripe.subscriptions.create({
      customer: customer.id,
      items: [{ price: cfg.fixedPrice.id }, { price: cfg.overagePrice.id }],
      collection_method: "send_invoice",
      days_until_due: 30,
      metadata: { vc_run: runId },
    }),
  );
  const item = sub.items.data.find((i) => i.price.id === cfg.overagePrice.id)!;
  const periodEnd = item.current_period_end;
  console.log(`clock=${clock.id} customer=${customer.id} sub=${sub.id} periodEnd=${new Date(periodEnd * 1000).toISOString()}`);

  const submission = await submitMeterEvent(stripe, cfg.meter.event_name, customer.id, { identifier: `${runId}-u`, value: UNITS, timestamp: now });
  console.log("submission", submission.outcome, submission.error?.message ?? "");

  const summary = await pollBounded(
    () => meterSummaryTotal(stripe, cfg.meter.id, customer.id, Math.floor((now - 120) / 60) * 60, Math.ceil((now + 3600) / 60) * 60),
    (v) => v.total >= (submission.outcome === "accepted" ? UNITS : 0),
    POLL,
  );
  console.log("summary", summary.status, summary.value?.total, `${summary.elapsedMs}ms`);

  const adv1 = await advance(stripe, clock.id, periodEnd + 3600);
  console.log("advance past period end:", adv1.status, `${adv1.elapsedMs}ms`);
  // send_invoice drafts auto-finalize ~1h after creation; advance again.
  const adv2 = await advance(stripe, clock.id, periodEnd + 3 * 3600);
  console.log("advance +2h for finalization:", adv2.status, `${adv2.elapsedMs}ms`);

  const invoices = await stripe.invoices.list({ subscription: sub.id, limit: 10, expand: ["data.lines.data.pricing.price_details"] });
  const summarized = invoices.data.map((inv) => {
    assertTestMode(inv);
    return {
      id: inv.id,
      status: inv.status,
      billing_reason: inv.billing_reason,
      total: inv.total,
      period_start: inv.period_start,
      period_end: inv.period_end,
      lines: inv.lines.data.map((l) => {
        const p = l.pricing?.price_details?.price;
        return { description: l.description, quantity: l.quantity, amount: l.amount, priceId: typeof p === "string" ? p : p?.id, period: l.period };
      }),
    };
  });
  const cycle = summarized.find((i) => i.billing_reason === "subscription_cycle");
  const meteredLines = cycle?.lines.filter((l) => l.priceId === cfg.overagePrice.id) ?? [];
  const fixedLines = cycle?.lines.filter((l) => l.priceId === cfg.fixedPrice.id) ?? [];
  const meteredQty = meteredLines.reduce((a, l) => a + (l.quantity ?? 0), 0);
  const meteredAmt = meteredLines.reduce((a, l) => a + l.amount, 0);
  const fixedAmt = fixedLines.reduce((a, l) => a + l.amount, 0);
  const verdict = !cycle
    ? "inconclusive"
    : meteredQty === UNITS && meteredAmt === 200 && fixedAmt === 2000
      ? "pass"
      : "fail";

  const file = writeEvidence("test-clock", {
    label: "RECORDED SANDBOX RUN — subscription-generated invoice via test clock",
    runId,
    recordedAt: new Date().toISOString(),
    clock: clock.id,
    customer: customer.id,
    subscription: sub.id,
    submission,
    summary: { status: summary.status, total: summary.value?.total, elapsedMs: summary.elapsedMs },
    advances: [adv1.status, adv2.status],
    expected: { meteredQuantity: UNITS, meteredAmount: 200, fixedAmount: 2000 },
    observed: { meteredQty, meteredAmt, fixedAmt, cycleInvoice: cycle?.id, cycleStatus: cycle?.status },
    verdict,
    invoices: summarized,
  });
  for (const i of summarized) console.log(i.id, i.status, i.billing_reason, i.total, JSON.stringify(i.lines.map((l) => [l.quantity, l.amount])));
  console.log(`${verdict.toUpperCase()} cycle invoice metered qty=${meteredQty} amt=${meteredAmt} fixed=${fixedAmt}`);
  console.log(`evidence: ${file}`);

  // Clean up the clock (deletes its customer/subscription objects in the sandbox).
  if (process.env.KEEP_CLOCK !== "1") await stripe.testHelpers.testClocks.del(clock.id);
  if (verdict !== "pass") process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
