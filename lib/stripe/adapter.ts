import type Stripe from "stripe";
import { assertTestMode } from "./client";

export interface UsageEvent {
  /** Stable idempotency identifier from the application ledger. */
  identifier: string;
  value: number;
  timestamp?: number;
}

export interface SubmissionRecord {
  identifier: string;
  value: number;
  outcome: "accepted" | "rejected";
  stripeRequestId?: string;
  error?: { type?: string; code?: string; message: string; statusCode?: number };
  submittedAt: string;
}

/**
 * Billing adapter: receives emitted usage + configuration only.
 * It never sees expected/approved values.
 */
export async function submitMeterEvent(
  stripe: Stripe,
  eventName: string,
  customerId: string,
  ev: UsageEvent,
): Promise<SubmissionRecord> {
  const submittedAt = new Date().toISOString();
  try {
    const res = await stripe.billing.meterEvents.create({
      event_name: eventName,
      identifier: ev.identifier,
      ...(ev.timestamp ? { timestamp: ev.timestamp } : {}),
      payload: { stripe_customer_id: customerId, value: String(ev.value) },
    });
    assertTestMode(res);
    return {
      identifier: ev.identifier,
      value: ev.value,
      outcome: "accepted",
      stripeRequestId: res.lastResponse?.requestId,
      submittedAt,
    };
  } catch (e) {
    const err = e as Stripe.errors.StripeError;
    if (!err || typeof err !== "object" || !("type" in err)) throw e;
    return {
      identifier: ev.identifier,
      value: ev.value,
      outcome: "rejected",
      stripeRequestId: err.requestId,
      error: { type: err.type, code: err.code, message: err.message, statusCode: err.statusCode },
      submittedAt,
    };
  }
}

/** Sum of values for DISTINCT identifiers that Stripe accepted. */
export function acceptedUniqueTotal(records: SubmissionRecord[]): number {
  const seen = new Map<string, number>();
  for (const r of records) if (r.outcome === "accepted" && !seen.has(r.identifier)) seen.set(r.identifier, r.value);
  return [...seen.values()].reduce((a, b) => a + b, 0);
}
