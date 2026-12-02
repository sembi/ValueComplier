import type { AllowanceView } from "../billing/allowance";
import { conflict, notFound, validationFailed } from "../domain/errors";
import type { NotificationDispatcher } from "../events/notification-dispatcher";
import type { Scheduler } from "../jobs/scheduler";
import { HOUR_MS, isControllable, type Clock } from "../platform/clock";
import type { CustomerService } from "../services/customer-service";
import type { DocumentService } from "../services/document-service";
import type { ProcessingService } from "../services/processing-service";
import type { ProcessingStore } from "../store/in-memory-store";
import { ProcessingAction } from "./actions";

export type ActionFacts = Record<string, string | number>;

interface Services {
  store: ProcessingStore;
  clock: Clock;
  scheduler: Scheduler;
  customers: CustomerService;
  documents: DocumentService;
  processing: ProcessingService;
  notifications: NotificationDispatcher;
  allowance: AllowanceView;
}

type RefKind = "customer" | "document";

/**
 * Operations API. Validates an action, resolves caller references to ids and invokes the
 * corresponding service. Throws DomainError for invalid input or state.
 */
export class OperationsApi {
  private readonly refs: Record<RefKind, Map<string, string>> = { customer: new Map(), document: new Map() };

  constructor(private readonly s: Services) {}

  dispatch(input: unknown): ActionFacts {
    const parsed = ProcessingAction.safeParse(input);
    if (!parsed.success) {
      throw validationFailed(`Unsupported or malformed action: ${parsed.error.issues.map((i) => `${i.path.join(".") || "action"}: ${i.message}`).join("; ")}`);
    }
    const a = parsed.data;
    switch (a.type) {
      case "create_customer": {
        this.assertNewRef("customer", a.customer);
        const c = this.s.customers.create(a.name);
        this.refs.customer.set(a.customer, c.id);
        return { customerId: c.id, periodId: this.s.store.openPeriod(c.id).id };
      }
      case "upload_document": {
        this.assertNewRef("document", a.document);
        const doc = this.s.documents.upload({
          customerId: this.resolve("customer", a.customer),
          name: a.name,
          pageCount: a.pages,
          contentSeed: a.contentSeed,
          simulatedFailures: a.simulatedFailures?.map((f) => ({ pageNumber: f.page, reason: f.reason, failAttempts: f.failAttempts ?? 1 })),
        });
        this.refs.document.set(a.document, doc.id);
        return { documentId: doc.id, pageCount: doc.pageIds.length, documentStatus: doc.status };
      }
      case "process_document": {
        const id = this.resolve("document", a.document);
        const before = this.s.store.attempts.size;
        const doc = this.s.processing.processDocument(id);
        const pages = this.s.store.pagesOf(doc.id);
        return {
          documentStatus: doc.status,
          pagesProcessed: pages.filter((p) => p.status === "processed").length,
          pagesFailed: pages.filter((p) => p.status === "failed").length,
          attemptsStarted: this.s.store.attempts.size - before,
          creditsConsumedThisPeriod: this.s.allowance.forCustomer(doc.customerId).creditsConsumed,
        };
      }
      case "retry_page": {
        const docId = this.resolve("document", a.document);
        const page = this.s.store.pageByNumber(docId, a.page);
        const attempt = this.s.processing.retryPage(page.id);
        return {
          attemptId: attempt.id,
          attemptStatus: this.s.store.attempts.get(attempt.id)!.status,
          pageStatus: page.status,
          creditsConsumedThisPeriod: this.s.allowance.forCustomer(page.customerId).creditsConsumed,
        };
      }
      case "retry_failed_pages": {
        const docId = this.resolve("document", a.document);
        const before = this.s.store.attempts.size;
        this.s.processing.retryFailedPages(docId);
        const doc = this.s.store.getDocument(docId);
        return {
          attemptsStarted: this.s.store.attempts.size - before,
          documentStatus: doc.status,
          creditsConsumedThisPeriod: this.s.allowance.forCustomer(doc.customerId).creditsConsumed,
        };
      }
      case "redeliver_notification": {
        const page = this.s.store.pageByNumber(this.resolve("document", a.document), a.page);
        const d = this.s.notifications.redeliverLatestForPage(page.id);
        return { notificationId: d.notificationId, deliveryAttempt: d.attempt };
      }
      case "advance_clock": {
        const clock = this.s.clock;
        if (!isControllable(clock)) throw validationFailed("advance_clock is only available with a controllable clock");
        const totals: Record<string, number> = {};
        for (let h = 0; h < a.hours; h++) {
          clock.advance(HOUR_MS);
          for (const [job, n] of Object.entries(this.s.scheduler.runAll())) totals[job] = (totals[job] ?? 0) + n;
        }
        return { now: clock.now(), ...totals };
      }
    }
  }

  private resolve(kind: RefKind, ref: string): string {
    const id = this.refs[kind].get(ref);
    if (!id) throw notFound(kind, `reference "${ref}"`);
    return id;
  }

  private assertNewRef(kind: RefKind, ref: string): void {
    if (this.refs[kind].has(ref)) throw conflict(`${kind} reference "${ref}" is already in use`);
  }
}
