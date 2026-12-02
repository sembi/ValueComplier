import type { BillingPeriod } from "../domain/billing-period";
import type { Customer } from "../domain/customer";
import type { Document } from "../domain/document";
import { conflict, notFound } from "../domain/errors";
import type { NotificationDelivery, PageProcessedNotification } from "../domain/notification";
import type { Page } from "../domain/page";
import type { ProcessingAttempt } from "../domain/processing-attempt";
import type { UsageLedgerEntry, UsageRecord } from "../domain/usage";

export class ProcessingStore {
  readonly customers = new Map<string, Customer>();
  readonly periods: BillingPeriod[] = [];
  readonly documents = new Map<string, Document>();
  readonly pages = new Map<string, Page>();
  readonly attempts = new Map<string, ProcessingAttempt>();
  readonly notifications = new Map<string, PageProcessedNotification>();
  readonly deliveries: NotificationDelivery[] = [];
  readonly usageRecords: UsageRecord[] = [];
  readonly usageLedgerEntries: UsageLedgerEntry[] = [];

  getCustomer(id: string): Customer {
    const c = this.customers.get(id);
    if (!c) throw notFound("Customer", id);
    return c;
  }

  getDocument(id: string): Document {
    const d = this.documents.get(id);
    if (!d) throw notFound("Document", id);
    return d;
  }

  getPage(id: string): Page {
    const p = this.pages.get(id);
    if (!p) throw notFound("Page", id);
    return p;
  }

  pageByNumber(documentId: string, pageNumber: number): Page {
    const doc = this.getDocument(documentId);
    const page = doc.pageIds.map((id) => this.getPage(id)).find((p) => p.pageNumber === pageNumber);
    if (!page) throw notFound("Page", `${pageNumber} of document ${documentId}`);
    return page;
  }

  pagesOf(documentId: string): Page[] {
    return this.getDocument(documentId).pageIds.map((id) => this.getPage(id));
  }

  openPeriod(customerId: string): BillingPeriod {
    const p = this.periods.find((x) => x.customerId === customerId && x.status === "open");
    if (!p) throw conflict(`Customer ${customerId} has no open billing period`);
    return p;
  }

  latestNotificationForPage(pageId: string): PageProcessedNotification | undefined {
    return [...this.notifications.values()].filter((n) => n.pageId === pageId).at(-1);
  }
}
