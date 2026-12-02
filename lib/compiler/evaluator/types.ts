/** Non-billing domain evidence the evaluator may use (never usage records, ledger or Stripe data). */
export interface DomainEvidence {
  events: ReadonlyArray<{ type: string; subject: { type: string; id: string }; attributes: Record<string, string | number | boolean>; causedByStep: number; at: string }>;
  transitions: ReadonlyArray<{ entityType: string; entityId: string; from: string | null; to: string; step: number }>;
}

export type ConcreteRules = Record<string, unknown>;

export interface UnitEvaluation {
  units: number;
  /** Expected units attributed to the action (step index) that makes them billable. */
  unitsByStep: Record<number, number>;
  explanation: string[];
  /** Set when the expectation cannot be established from the available facts. */
  indeterminate?: string;
}

export interface ChargeComponents {
  currency: "usd";
  fixedFeeCents: number;
  includedUnits: number;
  overageUnits: number;
  usageCents: number;
  totalCents: number;
}

export interface Expectation {
  determinate: boolean;
  reason?: string;
  units: number;
  unitsByStep: Record<number, number>;
  charges: ChargeComponents;
  explanation: string[];
  /** Undecided dimensions on which the outcome depends. */
  dependsOn: string[];
  variantsEvaluated: number;
}
