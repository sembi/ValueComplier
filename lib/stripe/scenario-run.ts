import type Stripe from "stripe";
import { acceptedUniqueTotal, submitMeterEvent, type SubmissionRecord, type UsageEvent } from "./adapter";
import { createIsolatedCustomer, createSubscription } from "./setup";
import { linesForPrice, meterSummaryTotal, pollBounded, previewInvoice, type InvoicePreviewEvidence, type PollResult } from "./status";

export interface ScenarioRunInput {
  runId: string;
  scenarioId: string;
  eventName: string;
  meterId: string;
  subscriptionPriceIds: string[];
  meteredPriceId: string;
  events: UsageEvent[];
  poll: { maxAttempts: number; intervalMs: number };
}

export interface ScenarioRunEvidence {
  scenarioId: string;
  customerId: string;
  subscriptionId: string;
  submissions: SubmissionRecord[];
  acceptedUniqueTotal: number;
  summaryPoll: Omit<PollResult<unknown>, "value"> & { total?: number; summaries?: unknown };
  previewPoll: Omit<PollResult<unknown>, "value">;
  preview?: InvoicePreviewEvidence;
  metered: { present: boolean; quantity: number; amount: number };
  timings: { startedAt: string; eventsSubmittedAt: string; finishedAt: string };
}

const floorMin = (s: number) => Math.floor(s / 60) * 60;
const ceilMin = (s: number) => Math.ceil(s / 60) * 60;
const nowS = () => Math.floor(Date.now() / 1000);

export async function runScenario(stripe: Stripe, input: ScenarioRunInput): Promise<ScenarioRunEvidence> {
  const startedAt = new Date().toISOString();
  const windowStart = floorMin(nowS() - 120);

  const customer = await createIsolatedCustomer(stripe, input.runId, input.scenarioId);
  const sub = await createSubscription(stripe, customer.id, input.subscriptionPriceIds, input.runId, input.scenarioId);

  // Sequential, so duplicate redelivery is a genuine second delivery after the first.
  const submissions: SubmissionRecord[] = [];
  for (const ev of input.events) submissions.push(await submitMeterEvent(stripe, input.eventName, customer.id, ev));
  const eventsSubmittedAt = new Date().toISOString();
  const target = acceptedUniqueTotal(submissions);

  // Settled = Stripe's aggregate has caught up with what Stripe accepted (not with commercial expectations).
  const summaryPoll = await pollBounded(
    () => meterSummaryTotal(stripe, input.meterId, customer.id, windowStart, ceilMin(nowS() + 60)),
    (v) => v.total >= target,
    input.poll,
  );

  // Preview is settled when the metered line reflects the meter aggregate.
  const aggregate = summaryPoll.value?.total;
  const previewPoll = await pollBounded(
    () => previewInvoice(stripe, customer.id, sub.id),
    (p) => aggregate !== undefined && linesForPrice(p, input.meteredPriceId).quantity === aggregate,
    input.poll,
  );
  const m = previewPoll.value ? linesForPrice(previewPoll.value, input.meteredPriceId) : undefined;

  return {
    scenarioId: input.scenarioId,
    customerId: customer.id,
    subscriptionId: sub.id,
    submissions,
    acceptedUniqueTotal: target,
    summaryPoll: {
      status: summaryPoll.status,
      attempts: summaryPoll.attempts,
      elapsedMs: summaryPoll.elapsedMs,
      total: summaryPoll.value?.total,
      summaries: summaryPoll.value?.summaries,
    },
    previewPoll: { status: previewPoll.status, attempts: previewPoll.attempts, elapsedMs: previewPoll.elapsedMs },
    preview: previewPoll.value,
    metered: m ? { present: m.present, quantity: m.quantity, amount: m.amount } : { present: false, quantity: 0, amount: 0 },
    timings: { startedAt, eventsSubmittedAt, finishedAt: new Date().toISOString() },
  };
}
