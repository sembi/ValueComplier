import { conflict, notFound, validationFailed } from "../domain/errors";
import type { NotificationDispatcher } from "../events/notification-dispatcher";
import type { CustomerService } from "../services/customer-service";
import type { ExecutionService } from "../services/execution-service";
import type { ReportRequestService } from "../services/report-request-service";
import type { ReportFlowStore } from "../store/in-memory-store";
import { ReportFlowAction } from "./actions";

export type ActionFacts = Record<string, string | number>;

interface Services {
  store: ReportFlowStore;
  customers: CustomerService;
  requests: ReportRequestService;
  executions: ExecutionService;
  notifications: NotificationDispatcher;
}

type RefKind = "customer" | "request" | "execution";

/**
 * Operations API. Validates an action, resolves caller references to ids and invokes the
 * corresponding service. Throws DomainError for invalid input or state.
 */
export class OperationsApi {
  private readonly refs: Record<RefKind, Map<string, string>> = {
    customer: new Map(),
    request: new Map(),
    execution: new Map(),
  };

  constructor(private readonly s: Services) {}

  dispatch(input: unknown): ActionFacts {
    const parsed = ReportFlowAction.safeParse(input);
    if (!parsed.success) {
      throw validationFailed(`Unsupported or malformed action: ${parsed.error.issues.map((i) => `${i.path.join(".") || "action"}: ${i.message}`).join("; ")}`);
    }
    const action = parsed.data;
    switch (action.type) {
      case "create_customer": {
        this.assertNewRef("customer", action.customer);
        const customer = this.s.customers.create(action.name);
        this.refs.customer.set(action.customer, customer.id);
        return { customerId: customer.id };
      }
      case "submit_report_request": {
        this.assertNewRef("request", action.request);
        this.assertNewRef("execution", action.execution);
        const { request, execution } = this.s.requests.submit({
          customerId: this.resolve("customer", action.customer),
          template: action.template,
          parameters: action.parameters,
        });
        this.refs.request.set(action.request, request.id);
        this.refs.execution.set(action.execution, execution.id);
        return { requestId: request.id, executionId: execution.id, requestStatus: request.status, executionStatus: execution.status };
      }
      case "start_execution": {
        const execution = this.s.executions.start(this.resolve("execution", action.execution));
        return { executionId: execution.id, executionStatus: execution.status };
      }
      case "complete_execution": {
        const id = this.resolve("execution", action.execution);
        const execution =
          action.outcome === "succeeded"
            ? this.s.executions.complete(id, { outcome: "succeeded" })
            : this.s.executions.complete(id, { outcome: "failed", failureReason: action.failureReason ?? "" });
        const notification = this.s.store.notificationForExecution(execution.id)!;
        return {
          executionId: execution.id,
          executionStatus: execution.status,
          requestStatus: this.s.store.getRequest(execution.requestId).status,
          notificationId: notification.notificationId,
          ...(execution.artifactId ? { artifactId: execution.artifactId } : {}),
        };
      }
      case "replay_execution": {
        this.assertNewRef("execution", action.execution);
        const execution = this.s.executions.replay(this.resolve("execution", action.source), action.reason);
        this.refs.execution.set(action.execution, execution.id);
        return {
          executionId: execution.id,
          requestId: execution.requestId,
          attempt: execution.attempt,
          requestStatus: this.s.store.getRequest(execution.requestId).status,
        };
      }
      case "redeliver_notification": {
        const delivery = this.s.notifications.redeliverForExecution(this.resolve("execution", action.execution));
        return { notificationId: delivery.notificationId, deliveryId: delivery.deliveryId, deliveryAttempt: delivery.attempt };
      }
    }
  }

  /** Resolve a caller reference to an id (for reporting). */
  idFor(kind: RefKind, ref: string): string | undefined {
    return this.refs[kind].get(ref);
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
