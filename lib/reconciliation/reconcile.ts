/**
 * Per-scenario three-way reconciliation:
 *   expected (approved policy, independent) vs application usage ledger vs billing provider.
 * Quantity and amount are both compared; matching totals alone never pass.
 */
export type ReconciliationOutcome =
  | "match"
  | "overbilling"
  | "underbilling"
  | "ingestion_mismatch"
  | "price_mismatch"
  | "inconclusive";

export type ReconciliationCause =
  | "none"
  | "application_logic"
  | "billing_ingestion"
  | "billing_configuration"
  | "missing_evidence";

export interface ReconcileInput {
  expected: { quantity: number; amount: number };
  application: { quantity: number };
  /** Omit for local (pre-billing) checks; amounts are then not compared. */
  billing?: { status: "settled" | "pending" | "inconclusive"; quantity?: number; amount?: number };
}

export interface ReconcileResult {
  outcome: ReconciliationOutcome;
  cause: ReconciliationCause;
  details: string[];
}

export function reconcile({ expected, application, billing }: ReconcileInput): ReconcileResult {
  if (billing) {
    if (billing.status !== "settled" || billing.quantity === undefined || billing.amount === undefined) {
      return { outcome: "inconclusive", cause: "missing_evidence", details: [`billing evidence ${billing.status}`] };
    }
    if (billing.quantity !== application.quantity) {
      return {
        outcome: "ingestion_mismatch",
        cause: "billing_ingestion",
        details: [`application emitted ${application.quantity}, billing provider aggregated ${billing.quantity}`],
      };
    }
  }

  const q = application.quantity;
  if (q > expected.quantity) {
    return { outcome: "overbilling", cause: "application_logic", details: [`quantity ${q} > expected ${expected.quantity}`] };
  }
  if (q < expected.quantity) {
    return { outcome: "underbilling", cause: "application_logic", details: [`quantity ${q} < expected ${expected.quantity}`] };
  }
  if (billing && billing.amount !== expected.amount) {
    return {
      outcome: "price_mismatch",
      cause: "billing_configuration",
      details: [`amount ${billing.amount} != expected ${expected.amount} at matching quantity ${q}`],
    };
  }
  return { outcome: "match", cause: "none", details: [] };
}
