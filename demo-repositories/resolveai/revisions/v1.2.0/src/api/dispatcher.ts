import { conflict, notFound, validationFailed } from "../domain/errors";
import type { NotificationDispatcher } from "../events/notification-dispatcher";
import type { Scheduler } from "../jobs/scheduler";
import { HOUR_MS, isControllable, type Clock } from "../platform/clock";
import type { AIAgentService } from "../services/ai-agent-service";
import type { ApprovalService } from "../services/approval-service";
import type { ConversationService } from "../services/conversation-service";
import type { CustomerService } from "../services/customer-service";
import type { IssueService } from "../services/issue-service";
import type { SupportStore } from "../store/in-memory-store";
import { SupportAction } from "./actions";

export type ActionFacts = Record<string, string | number>;

interface Services {
  store: SupportStore;
  clock: Clock;
  scheduler: Scheduler;
  customers: CustomerService;
  issues: IssueService;
  conversations: ConversationService;
  ai: AIAgentService;
  approvals: ApprovalService;
  notifications: NotificationDispatcher;
}

type RefKind = "customer" | "issue" | "action";

/**
 * Operations API. Validates an action, resolves caller references to ids and invokes the
 * corresponding service. Throws DomainError for invalid input or state.
 */
export class OperationsApi {
  private readonly refs: Record<RefKind, Map<string, string>> = { customer: new Map(), issue: new Map(), action: new Map() };

  constructor(private readonly s: Services) {}

  dispatch(input: unknown): ActionFacts {
    const parsed = SupportAction.safeParse(input);
    if (!parsed.success) {
      throw validationFailed(
        `Unsupported or malformed action: ${parsed.error.issues.map((i) => `${i.path.join(".") || "action"}: ${i.message}`).join("; ")}`,
      );
    }
    const a = parsed.data;
    switch (a.type) {
      case "create_customer": {
        this.assertNewRef("customer", a.customer);
        const customer = this.s.customers.create(a.name);
        this.refs.customer.set(a.customer, customer.id);
        return { customerId: customer.id };
      }
      case "open_issue": {
        this.assertNewRef("issue", a.issue);
        const issue = this.s.issues.open(this.resolve("customer", a.customer), a.subject, a.channel);
        this.refs.issue.set(a.issue, issue.id);
        return { issueId: issue.id, conversationId: issue.conversationId, conversationStatus: this.conversationOf(a.issue).status };
      }
      case "customer_message": {
        const c = this.s.conversations.customerMessage(this.conversationOf(a.issue).id, a.message);
        return { conversationStatus: c.status };
      }
      case "ai_respond": {
        const r = this.s.ai.respond(this.conversationOf(a.issue).id, a.outcome);
        return { aiResponseId: r.id, conversationStatus: this.conversationOf(a.issue).status };
      }
      case "propose_action": {
        this.assertNewRef("action", a.action);
        const p = this.s.ai.propose(this.conversationOf(a.issue).id, a.kind);
        this.refs.action.set(a.action, p.id);
        return { proposedActionId: p.id, actionStatus: p.status, conversationStatus: this.conversationOf(a.issue).status };
      }
      case "approve_action":
      case "decline_action": {
        const id = this.resolve("action", a.action);
        const approval =
          a.type === "approve_action" ? this.s.approvals.approve(id, a.agent) : this.s.approvals.decline(id, a.agent, a.reason);
        const action = this.s.store.getProposedAction(id);
        return { approvalId: approval.id, actionStatus: action.status, conversationStatus: this.s.store.getConversation(action.conversationId).status };
      }
      case "execute_action": {
        const x = this.s.ai.execute(this.resolve("action", a.action));
        const action = this.s.store.getProposedAction(x.proposedActionId);
        return { executionId: x.id, actionStatus: action.status, conversationStatus: this.s.store.getConversation(x.conversationId).status };
      }
      case "take_over": {
        const t = this.s.conversations.takeOver(this.conversationOf(a.issue).id, a.agent);
        return { takeoverId: t.id, conversationStatus: this.conversationOf(a.issue).status };
      }
      case "confirm_resolution": {
        const { confirmation, closure } = this.s.conversations.confirmResolution(this.conversationOf(a.issue).id);
        return { confirmationId: confirmation.id, closureId: closure.id, closureReason: closure.reason, issueStatus: this.issueOf(a.issue).status };
      }
      case "close_conversation": {
        const closure = this.s.conversations.agentClose(this.conversationOf(a.issue).id, a.agent, a.note);
        return { closureId: closure.id, closureReason: closure.reason, issueStatus: this.issueOf(a.issue).status };
      }
      case "reopen_issue": {
        const r = this.s.issues.reopen(this.resolve("issue", a.issue), a.reason);
        return { reopeningId: r.id, hoursSinceClosure: r.hoursSinceClosure, issueStatus: this.issueOf(a.issue).status, conversationStatus: this.conversationOf(a.issue).status };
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
      case "redeliver_notification": {
        const d = this.s.notifications.redeliverLatest(this.resolve("issue", a.issue));
        return { notificationId: d.notificationId, deliveryId: d.deliveryId, deliveryAttempt: d.attempt };
      }
    }
  }

  private issueOf(ref: string) {
    return this.s.store.getIssue(this.resolve("issue", ref));
  }

  private conversationOf(ref: string) {
    return this.s.store.getConversation(this.issueOf(ref).conversationId);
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
