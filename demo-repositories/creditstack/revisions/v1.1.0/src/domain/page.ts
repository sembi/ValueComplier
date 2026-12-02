import { invalidTransition } from "./errors";

export type PageStatus = "pending" | "processing" | "processed" | "failed";

/**
 * One page of an uploaded document. The page id is stable for the life of the page,
 * independent of how many processing attempts it takes.
 */
export interface Page {
  id: string;
  documentId: string;
  customerId: string;
  pageNumber: number;
  /** Hash of the page content; identical pages in different documents share a hash. */
  contentHash: string;
  status: PageStatus;
  attemptIds: string[];
  extractedFieldCount?: number;
}

const PAGE_TRANSITIONS: Record<PageStatus, PageStatus[]> = {
  pending: ["processing"],
  processing: ["processed", "failed"],
  failed: ["processing"],
  processed: [],
};

export function assertPageTransition(page: Page, to: PageStatus): void {
  if (!PAGE_TRANSITIONS[page.status].includes(to)) throw invalidTransition("Page", page.id, page.status, to);
}
