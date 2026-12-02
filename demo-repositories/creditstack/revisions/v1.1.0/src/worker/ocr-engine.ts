import { RETRYABLE_FAILURES, type FailureReason } from "../domain/processing-attempt";
import type { Page } from "../domain/page";
import { fnv1a } from "../platform/checksum";

export type EngineResult = { ok: true; extractedFieldCount: number } | { ok: false; reason: FailureReason };

/** Planned failure for a page in the sandbox engine. */
export interface SimulatedFailure {
  reason: FailureReason;
  /** For transient reasons: how many consecutive attempts fail before the page succeeds. */
  failAttempts: number;
}

/**
 * Sandbox OCR / extraction engine. Deterministic: a page succeeds unless a failure was planned for it
 * at upload time (used for demos and integration tests). Transient failures stop after the planned
 * number of attempts; permanent failures (non-retryable reasons) never succeed.
 */
export class SandboxOcrEngine {
  private readonly plans = new Map<string, SimulatedFailure & { used: number }>();

  planFailure(pageId: string, failure: SimulatedFailure): void {
    this.plans.set(pageId, { ...failure, used: 0 });
  }

  process(page: Page): EngineResult {
    const plan = this.plans.get(page.id);
    if (plan) {
      const permanent = !RETRYABLE_FAILURES.includes(plan.reason);
      if (permanent || plan.used < plan.failAttempts) {
        plan.used++;
        return { ok: false, reason: plan.reason };
      }
    }
    return { ok: true, extractedFieldCount: 8 + (parseInt(fnv1a(page.contentHash).slice(0, 2), 16) % 12) };
  }
}
