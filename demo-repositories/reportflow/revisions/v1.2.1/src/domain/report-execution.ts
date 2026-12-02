import { invalidTransition } from "./errors";

export type ExecutionStatus = "queued" | "running" | "succeeded" | "failed";

/** Why an execution was queued. */
export type ExecutionTrigger = "initial" | "replay";

export interface ReportExecution {
  id: string;
  requestId: string;
  customerId: string;
  /** 1-based position of this execution within its request. */
  attempt: number;
  trigger: ExecutionTrigger;
  /** For replays: the execution that was replayed. */
  replayOf?: string;
  replayReason?: string;
  status: ExecutionStatus;
  queuedAt: string;
  startedAt?: string;
  finishedAt?: string;
  failureReason?: string;
  artifactId?: string;
}

const EXECUTION_TRANSITIONS: Record<ExecutionStatus, ExecutionStatus[]> = {
  queued: ["running"],
  running: ["succeeded", "failed"],
  succeeded: [],
  failed: [],
};

export function isTerminal(status: ExecutionStatus): boolean {
  return status === "succeeded" || status === "failed";
}

export function assertExecutionTransition(execution: ReportExecution, to: ExecutionStatus): void {
  if (!EXECUTION_TRANSITIONS[execution.status].includes(to)) {
    throw invalidTransition("Execution", execution.id, execution.status, to);
  }
}
