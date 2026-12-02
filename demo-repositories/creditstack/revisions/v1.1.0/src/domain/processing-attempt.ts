import { invalidTransition } from "./errors";

/** What started an attempt. */
export type AttemptTrigger = "initial" | "manual_retry" | "automatic_retry";

export type AttemptStatus = "running" | "succeeded" | "failed";

export type FailureReason = "ocr_timeout" | "rate_limited" | "unreadable_scan" | "unsupported_format";

/** Transient failures can succeed on another attempt; the others cannot. */
export const RETRYABLE_FAILURES: readonly FailureReason[] = ["ocr_timeout", "rate_limited"];

export interface ProcessingAttempt {
  id: string;
  pageId: string;
  documentId: string;
  customerId: string;
  /** 1-based position among this page's attempts. */
  attemptNumber: number;
  trigger: AttemptTrigger;
  status: AttemptStatus;
  startedAt: string;
  finishedAt?: string;
  failureReason?: FailureReason;
  retryable?: boolean;
}

const ATTEMPT_TRANSITIONS: Record<AttemptStatus, AttemptStatus[]> = {
  running: ["succeeded", "failed"],
  succeeded: [],
  failed: [],
};

export function assertAttemptTransition(attempt: ProcessingAttempt, to: AttemptStatus): void {
  if (!ATTEMPT_TRANSITIONS[attempt.status].includes(to)) throw invalidTransition("Processing attempt", attempt.id, attempt.status, to);
}
