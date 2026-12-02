import type { ActivityLog } from "../activity/activity-log";
import type { ReportExecution } from "../domain/report-execution";
import type { ReportRequest, ReportTemplateId } from "../domain/report-request";
import type { Clock } from "../platform/clock";
import type { IdGenerator } from "../platform/ids";
import type { ReportFlowStore } from "../store/in-memory-store";
import type { ExecutionService } from "./execution-service";
import { validateParameters } from "./report-renderer";

export interface SubmitReportRequest {
  customerId: string;
  template: ReportTemplateId;
  parameters: Record<string, string>;
}

export class ReportRequestService {
  constructor(
    private readonly store: ReportFlowStore,
    private readonly executions: ExecutionService,
    private readonly activity: ActivityLog,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  /** Accepts a new report request and queues its first execution. */
  submit(input: SubmitReportRequest): { request: ReportRequest; execution: ReportExecution } {
    this.store.getCustomer(input.customerId);
    validateParameters(input.template, input.parameters);
    const request: ReportRequest = {
      id: this.ids.next("req"),
      customerId: input.customerId,
      template: input.template,
      parameters: { ...input.parameters },
      status: "open",
      submittedAt: this.clock.now(),
      executionIds: [],
    };
    this.store.requests.set(request.id, request);
    this.activity.record("report_request", request.id, null, request.status);
    const execution = this.executions.enqueue(request, "initial");
    return { request, execution };
  }
}
