import type { ActivityLog } from "../activity/activity-log";
import { conflict, validationFailed } from "../domain/errors";
import {
  assertExecutionTransition,
  isTerminal,
  type ExecutionStatus,
  type ExecutionTrigger,
  type ReportExecution,
} from "../domain/report-execution";
import { assertRequestTransition, type ReportRequest, type ReportRequestStatus } from "../domain/report-request";
import type { CompletionNotifier } from "../events/completion-notifier";
import type { Clock } from "../platform/clock";
import type { IdGenerator } from "../platform/ids";
import type { ReportFlowStore } from "../store/in-memory-store";
import type { ReportRenderer } from "./report-renderer";

export type ExecutionOutcome = { outcome: "succeeded" } | { outcome: "failed"; failureReason: string };

export class ExecutionService {
  constructor(
    private readonly store: ReportFlowStore,
    private readonly renderer: ReportRenderer,
    private readonly notifier: CompletionNotifier,
    private readonly activity: ActivityLog,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  enqueue(request: ReportRequest, trigger: ExecutionTrigger, replay?: { of: string; reason?: string }): ReportExecution {
    const execution: ReportExecution = {
      id: this.ids.next("exe"),
      requestId: request.id,
      customerId: request.customerId,
      attempt: request.executionIds.length + 1,
      trigger,
      ...(replay ? { replayOf: replay.of, ...(replay.reason ? { replayReason: replay.reason } : {}) } : {}),
      status: "queued",
      queuedAt: this.clock.now(),
    };
    this.store.executions.set(execution.id, execution);
    request.executionIds.push(execution.id);
    this.activity.record("report_execution", execution.id, null, execution.status);
    return execution;
  }

  start(executionId: string): ReportExecution {
    const execution = this.store.getExecution(executionId);
    this.transition(execution, "running");
    execution.startedAt = this.clock.now();
    return execution;
  }

  complete(executionId: string, result: ExecutionOutcome): ReportExecution {
    const execution = this.store.getExecution(executionId);
    const request = this.store.getRequest(execution.requestId);
    if (result.outcome === "failed" && !result.failureReason.trim()) {
      throw validationFailed("A failed execution needs a failure reason");
    }
    this.transition(execution, result.outcome);
    execution.finishedAt = this.clock.now();

    if (result.outcome === "succeeded") {
      const artifact = this.renderer.render(request, execution);
      this.store.artifacts.set(artifact.id, artifact);
      execution.artifactId = artifact.id;
      request.latestArtifactId = artifact.id;
    } else {
      execution.failureReason = result.failureReason.trim();
    }

    this.updateRequestStatus(request);
    this.notifier.executionFinished(execution);
    return execution;
  }

  /** Queues a new execution of the same request, based on a finished execution. */
  replay(sourceExecutionId: string, reason?: string): ReportExecution {
    const source = this.store.getExecution(sourceExecutionId);
    if (!isTerminal(source.status)) {
      throw conflict(`Execution ${source.id} is ${source.status}; only finished executions can be replayed`);
    }
    const request = this.store.getRequest(source.requestId);
    const pending = this.store.executionsForRequest(request.id).find((e) => !isTerminal(e.status));
    if (pending) throw conflict(`Request ${request.id} already has execution ${pending.id} in progress`);
    const execution = this.enqueue(request, "replay", { of: source.id, reason });
    this.updateRequestStatus(request);
    return execution;
  }

  private transition(execution: ReportExecution, to: ExecutionStatus): void {
    assertExecutionTransition(execution, to);
    const from = execution.status;
    execution.status = to;
    this.activity.record("report_execution", execution.id, from, to);
  }

  private updateRequestStatus(request: ReportRequest): void {
    const executions = this.store.executionsForRequest(request.id);
    let next: ReportRequestStatus;
    if (executions.some((e) => e.status === "succeeded")) next = "fulfilled";
    else if (executions.some((e) => !isTerminal(e.status))) next = "open";
    else next = "unfulfilled";
    if (next === request.status) return;
    assertRequestTransition(request, next);
    const from = request.status;
    request.status = next;
    this.activity.record("report_request", request.id, from, next);
  }
}
