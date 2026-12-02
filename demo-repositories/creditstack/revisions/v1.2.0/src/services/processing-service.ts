import type { ActivityLog } from "../activity/activity-log";
import { assertDocumentTransition, type Document, type DocumentStatus } from "../domain/document";
import { conflict } from "../domain/errors";
import { assertPageTransition, type Page } from "../domain/page";
import { RETRYABLE_FAILURES, assertAttemptTransition, type AttemptTrigger, type ProcessingAttempt } from "../domain/processing-attempt";
import type { EventBus } from "../events/event-bus";
import type { NotificationDispatcher } from "../events/notification-dispatcher";
import type { Clock } from "../platform/clock";
import type { IdGenerator } from "../platform/ids";
import type { ProcessingStore } from "../store/in-memory-store";
import type { SandboxOcrEngine } from "../worker/ocr-engine";

/** Runs processing attempts for document pages. */
export class ProcessingService {
  constructor(
    private readonly store: ProcessingStore,
    private readonly engine: SandboxOcrEngine,
    private readonly notifications: NotificationDispatcher,
    private readonly bus: EventBus,
    private readonly activity: ActivityLog,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  /** Processes every pending page of a newly uploaded document. */
  processDocument(documentId: string): Document {
    const doc = this.store.getDocument(documentId);
    if (doc.status !== "uploaded") throw conflict(`Document ${doc.id} is ${doc.status}; it has already been processed`);
    this.setDocumentStatus(doc, "processing", "worker");
    for (const page of this.store.pagesOf(doc.id)) {
      if (page.status === "pending") this.runAttempt(page, "initial");
    }
    this.settleDocument(doc);
    return doc;
  }

  /** Customer-initiated retry of one failed page. */
  retryPage(pageId: string): ProcessingAttempt {
    const page = this.store.getPage(pageId);
    const doc = this.store.getDocument(page.documentId);
    if (page.status !== "failed") throw conflict(`Page ${page.id} is ${page.status}; only failed pages can be retried`);
    if (doc.status === "completed_with_failures") this.setDocumentStatus(doc, "processing", "customer");
    const attempt = this.runAttempt(page, "manual_retry");
    this.settleDocument(doc);
    return attempt;
  }

  /** Customer-initiated retry of every failed page of a document. Returns the attempts started. */
  retryFailedPages(documentId: string): ProcessingAttempt[] {
    const doc = this.store.getDocument(documentId);
    if (doc.status === "uploaded") throw conflict(`Document ${doc.id} has not been processed yet`);
    const failed = this.store.pagesOf(doc.id).filter((p) => p.status === "failed");
    return failed.map((p) => this.retryPage(p.id));
  }

  runAttempt(page: Page, trigger: AttemptTrigger): ProcessingAttempt {
    assertPageTransition(page, "processing");
    const actor = trigger === "manual_retry" ? "customer" : trigger === "initial" ? "worker" : `system:${trigger}`;
    this.activity.record("page", page.id, page.status, "processing", actor);
    page.status = "processing";
    const attempt: ProcessingAttempt = {
      id: this.ids.next("att"),
      pageId: page.id,
      documentId: page.documentId,
      customerId: page.customerId,
      attemptNumber: page.attemptIds.length + 1,
      trigger,
      status: "running",
      startedAt: this.clock.now(),
    };
    this.store.attempts.set(attempt.id, attempt);
    page.attemptIds.push(attempt.id);
    this.activity.record("processing_attempt", attempt.id, null, "running", actor);

    const result = this.engine.process(page);
    const outcome = result.ok ? "succeeded" : "failed";
    assertAttemptTransition(attempt, outcome);
    attempt.status = outcome;
    attempt.finishedAt = this.clock.now();
    this.activity.record("processing_attempt", attempt.id, "running", outcome, "worker");
    if (result.ok) {
      page.extractedFieldCount = result.extractedFieldCount;
    } else {
      attempt.failureReason = result.reason;
      attempt.retryable = RETRYABLE_FAILURES.includes(result.reason);
    }
    const pageStatus = result.ok ? "processed" : "failed";
    assertPageTransition(page, pageStatus);
    this.activity.record("page", page.id, page.status, pageStatus, "worker");
    page.status = pageStatus;

    this.notifications.publish({
      notificationId: this.ids.next("ntf"),
      type: "page.processing.completed",
      customerId: page.customerId,
      documentId: page.documentId,
      pageId: page.id,
      attemptId: attempt.id,
      outcome,
      ...(attempt.failureReason ? { failureReason: attempt.failureReason } : {}),
      occurredAt: attempt.finishedAt,
    });
    this.bus.publish("attempt.finished", { attempt, page });
    return attempt;
  }

  private settleDocument(doc: Document): void {
    const pages = this.store.pagesOf(doc.id);
    if (pages.some((p) => p.status === "pending" || p.status === "processing")) return;
    const next: DocumentStatus = pages.every((p) => p.status === "processed") ? "processed" : "completed_with_failures";
    if (doc.status === next) return;
    this.setDocumentStatus(doc, next, "worker");
  }

  private setDocumentStatus(doc: Document, to: DocumentStatus, actor: string): void {
    assertDocumentTransition(doc, to);
    this.activity.record("document", doc.id, doc.status, to, actor);
    doc.status = to;
  }
}
