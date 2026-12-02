/**
 * Common execution interface for sample applications.
 * The runner never receives expected values or approved commercial policy.
 */
import type { z } from "zod";

export interface SimulatedClock {
  now(): string;
  advance(ms: number): void;
}

export interface ActionDescriptor {
  type: string;
  summary: string;
  parameters: Record<string, string>;
  resultFacts: string[];
}

export interface StateTransition {
  entityType: string;
  entityId: string;
  from: string | null;
  to: string;
  at: string;
}

export interface NotificationTrace {
  notificationId: string;
  deliveryId: string;
  deliveryAttempt: number;
  subject: { type: string; id: string };
  outcome: string;
  deliveredAt: string;
}

/** A usage record emitted by the application's own billing implementation. */
export interface AppUsageRecord {
  usageId: string;
  /** Application idempotency key; also used to namespace the billing-provider event identifier. */
  usageKey: string;
  meter: string;
  quantity: number;
  customerId: string;
  source: { type: string; id: string };
  related: Record<string, string>;
  reason: string;
  occurredAt: string;
}

export interface UsageLedgerTrace {
  usageKey: string;
  outcome: "recorded" | "duplicate_ignored";
  usageId: string;
  trigger: Record<string, string>;
  at: string;
}

export interface AppInstance {
  /** Execute one validated action; throws on domain errors. Returns observable facts. */
  dispatch(action: unknown): Record<string, string | number>;
  /** Append-only logs (the runner diffs them per step). */
  transitions(): readonly StateTransition[];
  notifications(): readonly NotificationTrace[];
  usage(): readonly AppUsageRecord[];
  ledger(): readonly UsageLedgerTrace[];
  snapshot(): unknown;
}

export interface SampleAppRevision {
  repoId: string;
  ref: string;
  /** Root of the exact source executed for this revision (repo-relative). */
  sourceRoot: string;
  actionSchema: z.ZodType;
  actionCatalog: readonly ActionDescriptor[];
  create(ctx: { clock: SimulatedClock }): AppInstance;
}

export interface StepTrace {
  index: number;
  action: unknown;
  ok: boolean;
  error?: { code: string; message: string };
  facts?: Record<string, string | number>;
  transitions: StateTransition[];
  notifications: NotificationTrace[];
  usage: AppUsageRecord[];
  ledger: UsageLedgerTrace[];
}

export interface TracedUsage extends AppUsageRecord {
  causedByStep: number;
  causedByAction: string;
}

export interface ExecutionTrace {
  repoId: string;
  ref: string;
  sourceRoot: string;
  status: "completed" | "rejected";
  rejection?: { step: number | null; reason: string };
  steps: StepTrace[];
  usage: TracedUsage[];
  finalState: unknown;
}
