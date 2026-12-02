import type { ActivityLog } from "../activity/activity-log";
import type { Document } from "../domain/document";
import { validationFailed } from "../domain/errors";
import type { Page } from "../domain/page";
import { MAX_PAGES_PER_DOCUMENT } from "../config";
import { fnv1a } from "../platform/checksum";
import type { Clock } from "../platform/clock";
import type { IdGenerator } from "../platform/ids";
import type { ProcessingStore } from "../store/in-memory-store";
import type { SandboxOcrEngine, SimulatedFailure } from "../worker/ocr-engine";

export interface UploadDocument {
  customerId: string;
  name: string;
  pageCount: number;
  /** Pages with the same seed and page number have identical content. Defaults to the document id. */
  contentSeed?: string;
  simulatedFailures?: Array<{ pageNumber: number } & SimulatedFailure>;
}

export class DocumentService {
  constructor(
    private readonly store: ProcessingStore,
    private readonly engine: SandboxOcrEngine,
    private readonly activity: ActivityLog,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  upload(input: UploadDocument): Document {
    this.store.getCustomer(input.customerId);
    if (!input.name.trim()) throw validationFailed("Document name is required");
    if (input.pageCount < 1 || input.pageCount > MAX_PAGES_PER_DOCUMENT) {
      throw validationFailed(`Documents must have between 1 and ${MAX_PAGES_PER_DOCUMENT} pages`);
    }
    const doc: Document = {
      id: this.ids.next("doc"),
      customerId: input.customerId,
      name: input.name.trim(),
      status: "uploaded",
      pageIds: [],
      uploadedAt: this.clock.now(),
    };
    const seed = input.contentSeed ?? doc.id;
    for (let n = 1; n <= input.pageCount; n++) {
      const page: Page = {
        id: this.ids.next("pg"),
        documentId: doc.id,
        customerId: doc.customerId,
        pageNumber: n,
        contentHash: fnv1a(`${seed}#${n}`),
        status: "pending",
        attemptIds: [],
      };
      this.store.pages.set(page.id, page);
      doc.pageIds.push(page.id);
    }
    for (const f of input.simulatedFailures ?? []) {
      const pageId = doc.pageIds[f.pageNumber - 1];
      if (!pageId) throw validationFailed(`Simulated failure refers to page ${f.pageNumber}, which does not exist`);
      this.engine.planFailure(pageId, { reason: f.reason, failAttempts: f.failAttempts });
    }
    this.store.documents.set(doc.id, doc);
    this.activity.record("document", doc.id, null, doc.status, "customer");
    return doc;
  }
}
