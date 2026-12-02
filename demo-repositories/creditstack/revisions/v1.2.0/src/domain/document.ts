import { invalidTransition } from "./errors";

/**
 * uploaded                 – pages created, nothing processed yet
 * processing               – pages are being processed
 * processed                – every page processed
 * completed_with_failures  – processing finished, at least one page failed
 */
export type DocumentStatus = "uploaded" | "processing" | "processed" | "completed_with_failures";

export interface Document {
  id: string;
  customerId: string;
  name: string;
  status: DocumentStatus;
  pageIds: string[];
  uploadedAt: string;
}

const DOCUMENT_TRANSITIONS: Record<DocumentStatus, DocumentStatus[]> = {
  uploaded: ["processing"],
  processing: ["processed", "completed_with_failures"],
  completed_with_failures: ["processing"],
  processed: [],
};

export function assertDocumentTransition(doc: Document, to: DocumentStatus): void {
  if (!DOCUMENT_TRANSITIONS[doc.status].includes(to)) throw invalidTransition("Document", doc.id, doc.status, to);
}
