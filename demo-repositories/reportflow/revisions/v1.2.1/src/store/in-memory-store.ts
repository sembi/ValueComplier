import type { Customer } from "../domain/customer";
import { notFound } from "../domain/errors";
import type { ExecutionCompletedNotification, NotificationDelivery } from "../domain/notification";
import type { ReportArtifact } from "../domain/report-artifact";
import type { ReportExecution } from "../domain/report-execution";
import type { ReportRequest } from "../domain/report-request";
import type { UsageLedgerEntry, UsageRecord } from "../domain/usage";

export class ReportFlowStore {
  readonly customers = new Map<string, Customer>();
  readonly requests = new Map<string, ReportRequest>();
  readonly executions = new Map<string, ReportExecution>();
  readonly artifacts = new Map<string, ReportArtifact>();
  readonly notifications = new Map<string, ExecutionCompletedNotification>();
  readonly deliveries: NotificationDelivery[] = [];
  readonly usageRecords: UsageRecord[] = [];
  readonly usageLedgerEntries: UsageLedgerEntry[] = [];

  getCustomer(id: string): Customer {
    const c = this.customers.get(id);
    if (!c) throw notFound("Customer", id);
    return c;
  }

  getRequest(id: string): ReportRequest {
    const r = this.requests.get(id);
    if (!r) throw notFound("Report request", id);
    return r;
  }

  getExecution(id: string): ReportExecution {
    const e = this.executions.get(id);
    if (!e) throw notFound("Execution", id);
    return e;
  }

  executionsForRequest(requestId: string): ReportExecution[] {
    return this.getRequest(requestId).executionIds.map((id) => this.getExecution(id));
  }

  notificationForExecution(executionId: string): ExecutionCompletedNotification | undefined {
    for (const n of this.notifications.values()) if (n.executionId === executionId) return n;
    return undefined;
  }
}
