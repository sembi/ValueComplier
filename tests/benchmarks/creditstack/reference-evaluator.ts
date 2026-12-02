/**
 * Independent ground truth for CreditStack scenarios.
 *
 * Reads ONLY the scenario's action list plus one documented product fact about the revision under
 * test (whether the platform retries transient failures automatically, and how many times). It does
 * not import the application, the runner, the usage ledger or Stripe output, and it uses its own
 * minimal page model (pages, planned failures, attempts) rather than the application's code.
 */

export type CreditPolicy = "successful_pages" | "all_attempts";

/** Plan: $20/month including 100 credits, then $0.20 per credit (amounts in cents). */
export const FIXED_FEE_CENTS = 2000;
export const INCLUDED_CREDITS = 100;
export const OVERAGE_CENTS = 20;

export function overageCents(units: number): number {
  return Math.max(0, units - INCLUDED_CREDITS) * OVERAGE_CENTS;
}
export function invoiceCents(units: number): number {
  return FIXED_FEE_CENTS + overageCents(units);
}

export interface PlatformFacts {
  /** Maximum automatic retries per page after transient failures (0 = none). */
  automaticRetries: number;
}

const TRANSIENT = new Set(["ocr_timeout", "rate_limited"]);

interface PageModel {
  failuresLeft: number; // Infinity for permanent failures
  transient: boolean;
  attempts: number;
  autoRetries: number;
  done: boolean;
  failed: boolean;
}

export interface CreditExpectation {
  policy: CreditPolicy;
  units: number;
  overage: number;
  invoice: number;
  attempts: number;
  successfulPages: number;
}

type A = Record<string, unknown>;

export function referenceExpectation(actions: readonly A[], policy: CreditPolicy, platform: PlatformFacts): CreditExpectation {
  const docs = new Map<string, PageModel[]>();

  const attempt = (p: PageModel) => {
    p.attempts++;
    if (p.failuresLeft > 0) {
      p.failuresLeft--;
      p.failed = true;
      p.done = false;
      // Platform retries transient failures by itself, within its retry limit.
      if (p.transient && p.autoRetries < platform.automaticRetries) {
        p.autoRetries++;
        attempt(p);
      }
      return;
    }
    p.failed = false;
    p.done = true;
  };

  for (const a of actions) {
    switch (a.type) {
      case "upload_document": {
        const pages: PageModel[] = Array.from({ length: Number(a.pages) }, () => ({
          failuresLeft: 0,
          attempts: 0,
          autoRetries: 0,
          done: false,
          failed: false,
          transient: false,
        }));
        for (const f of (a.simulatedFailures as Array<{ page: number; reason: string; failAttempts?: number }> | undefined) ?? []) {
          const transient = TRANSIENT.has(f.reason);
          pages[f.page - 1].failuresLeft = transient ? (f.failAttempts ?? 1) : Number.POSITIVE_INFINITY;
          pages[f.page - 1].transient = transient;
        }
        docs.set(String(a.document), pages);
        break;
      }
      case "process_document":
        for (const p of docs.get(String(a.document)) ?? []) attempt(p);
        break;
      case "retry_failed_pages":
        for (const p of docs.get(String(a.document)) ?? []) if (p.failed) attempt(p);
        break;
      case "retry_page": {
        const p = docs.get(String(a.document))?.[Number(a.page) - 1];
        if (p?.failed) attempt(p);
        break;
      }
      // create_customer, redeliver_notification, advance_clock: no consumption of their own
    }
  }

  const pages = [...docs.values()].flat();
  const attempts = pages.reduce((n, p) => n + p.attempts, 0);
  const successfulPages = pages.filter((p) => p.done).length;
  const units = policy === "successful_pages" ? successfulPages : attempts;
  return { policy, units, overage: overageCents(units), invoice: invoiceCents(units), attempts, successfulPages };
}

/** Documented product facts per revision (from release notes), used as evaluator input. */
export const PLATFORM_FACTS: Record<string, PlatformFacts> = {
  "v1.0.0": { automaticRetries: 0 },
  "v1.1.0": { automaticRetries: 2 },
  "v1.2.0": { automaticRetries: 2 },
};
