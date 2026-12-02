/**
 * PRIVATE CreditStack benchmark scenarios (never exposed to the investigation agent).
 * Pure action lists: scenario intent only. Prior usage in the billing period is created by really
 * uploading and processing a fully successful document earlier in the same period.
 */
export interface BenchmarkScenario {
  id: string;
  title: string;
  actions: Array<Record<string, unknown>>;
}

type Failure = { page: number; reason: string; failAttempts?: number };
const customer = { type: "create_customer", customer: "acme", name: "Acme Accounts Payable" };
const prior = (pages: number) => [
  { type: "upload_document", document: "prior", customer: "acme", name: "earlier-this-month.pdf", pages },
  { type: "process_document", document: "prior" },
];
const batch = (pages: number, simulatedFailures?: Failure[], extra: Record<string, unknown> = {}) => [
  { type: "upload_document", document: "batch", customer: "acme", name: "invoices-batch.pdf", pages, ...(simulatedFailures ? { simulatedFailures } : {}), ...extra },
  { type: "process_document", document: "batch" },
];
const transient5: Failure[] = [1, 2, 3, 4, 5].map((page) => ({ page, reason: "ocr_timeout" }));
const permanent5: Failure[] = [16, 17, 18, 19, 20].map((page) => ({ page, reason: "unreadable_scan" }));
const retry = { type: "retry_failed_pages", document: "batch" };

export const CREDITSTACK_SCENARIOS: BenchmarkScenario[] = [
  { id: "c1_all_success", title: "90 prior units + 20 successful pages", actions: [customer, ...prior(90), ...batch(20)] },
  { id: "c2_retry_recovers", title: "90 prior + 20 pages, five fail then succeed on retry", actions: [customer, ...prior(90), ...batch(20, transient5), retry] },
  { id: "c3_retry_recovers_70", title: "70 prior + the same retry scenario", actions: [customer, ...prior(70), ...batch(20, transient5), retry] },
  { id: "c4_boundary_99", title: "99 prior + one successful page", actions: [customer, ...prior(99), ...batch(1)] },
  { id: "c5_boundary_100", title: "100 prior + one successful page", actions: [customer, ...prior(100), ...batch(1)] },
  { id: "c6_unrecovered_failures", title: "90 prior + 15 successes and five unrecovered failures", actions: [customer, ...prior(90), ...batch(20, permanent5)] },
  {
    id: "c7_duplicate_notification",
    title: "Duplicate processing-completion notification",
    actions: [customer, ...prior(90), ...batch(20), { type: "redeliver_notification", document: "batch", page: 1 }, { type: "redeliver_notification", document: "batch", page: 7 }],
  },
  {
    id: "c8_identical_content",
    title: "Independent pages with identical content",
    actions: [
      customer,
      ...prior(90),
      { type: "upload_document", document: "copy-a", customer: "acme", name: "statement.pdf", pages: 10, contentSeed: "statement-2026-11" },
      { type: "process_document", document: "copy-a" },
      { type: "upload_document", document: "copy-b", customer: "acme", name: "statement (1).pdf", pages: 10, contentSeed: "statement-2026-11" },
      { type: "process_document", document: "copy-b" },
    ],
  },
];

/** Same customer request (no manual retries) on v1.0.0 and v1.1.0: automatic retries add attempts. */
export const PAIRED_AUTO_RETRY = {
  id: "p1_auto_retry_regression",
  baseRef: "v1.0.0",
  headRef: "v1.1.0",
  actions: [customer, ...prior(90), ...batch(20, transient5)],
};
