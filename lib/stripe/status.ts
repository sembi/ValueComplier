import type Stripe from "stripe";
import { assertTestMode } from "./client";

export type EvidenceStatus = "settled" | "pending" | "inconclusive";

export interface PollResult<T> {
  status: EvidenceStatus;
  value: T | undefined;
  attempts: number;
  elapsedMs: number;
}

/**
 * Bounded polling. Never loops forever. Returns `inconclusive` on timeout
 * rather than treating missing data as zero.
 */
export async function pollBounded<T>(
  fetchOnce: () => Promise<T>,
  isSettled: (v: T) => boolean,
  opts: { maxAttempts: number; intervalMs: number; sleep?: (ms: number) => Promise<void> },
): Promise<PollResult<T>> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const start = Date.now();
  let value: T | undefined;
  for (let attempt = 1; attempt <= opts.maxAttempts; attempt++) {
    value = await fetchOnce();
    if (isSettled(value)) return { status: "settled", value, attempts: attempt, elapsedMs: Date.now() - start };
    if (attempt < opts.maxAttempts) await sleep(opts.intervalMs);
  }
  return { status: "inconclusive", value, attempts: opts.maxAttempts, elapsedMs: Date.now() - start };
}

/** Aggregated meter value for one customer in [start, end). */
export async function meterSummaryTotal(
  stripe: Stripe,
  meterId: string,
  customerId: string,
  startTime: number,
  endTime: number,
): Promise<{ total: number; summaries: Array<{ id: string; aggregated_value: number; start_time: number; end_time: number }> }> {
  const res = await stripe.billing.meters.listEventSummaries(meterId, {
    customer: customerId,
    start_time: startTime,
    end_time: endTime,
    limit: 100,
  });
  const summaries = res.data.map((s) => {
    assertTestMode(s);
    return { id: s.id, aggregated_value: s.aggregated_value, start_time: s.start_time, end_time: s.end_time };
  });
  return { total: summaries.reduce((a, s) => a + s.aggregated_value, 0), summaries };
}

export interface PreviewLine {
  id: string;
  description: string | null;
  amount: number;
  currency: string;
  quantity: number | null;
  priceId: string | null;
  periodStart: number;
  periodEnd: number;
}

export interface InvoicePreviewEvidence {
  kind: "invoice_preview"; // explicitly NOT a finalized invoice
  currency: string;
  subtotal: number;
  total: number;
  periodStart: number;
  periodEnd: number;
  lines: PreviewLine[];
  stripeRequestId?: string;
}

export async function previewInvoice(
  stripe: Stripe,
  customerId: string,
  subscriptionId: string,
): Promise<InvoicePreviewEvidence> {
  const inv = await stripe.invoices.createPreview({
    customer: customerId,
    subscription: subscriptionId,
    expand: ["lines.data.pricing.price_details"],
  });
  assertTestMode(inv);
  const lines: PreviewLine[] = inv.lines.data.map((l) => {
    assertTestMode(l);
    const p = l.pricing?.price_details?.price;
    return {
      id: l.id,
      description: l.description,
      amount: l.amount,
      currency: l.currency,
      quantity: l.quantity,
      priceId: typeof p === "string" ? p : (p?.id ?? null),
      periodStart: l.period.start,
      periodEnd: l.period.end,
    };
  });
  return {
    kind: "invoice_preview",
    currency: inv.currency,
    subtotal: inv.subtotal,
    total: inv.total,
    periodStart: inv.period_start,
    periodEnd: inv.period_end,
    lines,
    stripeRequestId: inv.lastResponse?.requestId,
  };
}

/** Sum quantity/amount across preview lines for one price (tiered prices can split lines). */
export function linesForPrice(preview: InvoicePreviewEvidence, priceId: string) {
  const lines = preview.lines.filter((l) => l.priceId === priceId);
  return {
    present: lines.length > 0,
    quantity: lines.reduce((a, l) => a + (l.quantity ?? 0), 0),
    amount: lines.reduce((a, l) => a + l.amount, 0),
    lines,
  };
}
