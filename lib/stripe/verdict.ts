import type { EvidenceStatus } from "./status";

export type Verdict = "pass" | "fail" | "inconclusive";

export interface ExpectedCharge {
  /** Expected metered quantity (independent benchmark, never derived from Stripe output). */
  quantity: number;
  /** Expected metered line amount in cents. */
  amount: number;
}

export interface ObservedCharge {
  summaryStatus: EvidenceStatus;
  previewStatus: EvidenceStatus;
  meterAggregate: number | undefined;
  previewQuantity: number | undefined;
  previewAmount: number | undefined;
}

/**
 * Quantity AND amount must match. A correct amount with a wrong quantity fails.
 * Unsettled evidence is inconclusive, never a pass (zero is not a pass by default).
 */
export function judge(expected: ExpectedCharge, observed: ObservedCharge): { verdict: Verdict; reasons: string[] } {
  const reasons: string[] = [];
  if (observed.summaryStatus !== "settled") reasons.push(`meter summary ${observed.summaryStatus}`);
  if (observed.previewStatus !== "settled") reasons.push(`invoice preview ${observed.previewStatus}`);
  if (reasons.length) return { verdict: "inconclusive", reasons };

  if (observed.meterAggregate !== expected.quantity)
    reasons.push(`meter aggregate ${observed.meterAggregate} != expected quantity ${expected.quantity}`);
  if (observed.previewQuantity !== expected.quantity)
    reasons.push(`preview quantity ${observed.previewQuantity} != expected quantity ${expected.quantity}`);
  if (observed.previewAmount !== expected.amount)
    reasons.push(`preview amount ${observed.previewAmount} != expected amount ${expected.amount}`);
  return reasons.length ? { verdict: "fail", reasons } : { verdict: "pass", reasons: [] };
}
