import type { AIExecution } from "../domain/ai-execution";
import type { AIResponse } from "../domain/ai-response";
import type { Conversation } from "../domain/conversation";
import type { ConversationClosure } from "../domain/conversation-closure";
import type { Customer } from "../domain/customer";
import type { CustomerConfirmation } from "../domain/customer-confirmation";
import { notFound } from "../domain/errors";
import type { HumanApproval } from "../domain/human-approval";
import type { HumanTakeover } from "../domain/human-takeover";
import type { Issue } from "../domain/issue";
import type { IssueReopening } from "../domain/issue-reopening";
import type { ConversationClosedNotification, NotificationDelivery } from "../domain/notification";
import type { ProposedAction } from "../domain/proposed-action";
import type { UsageLedgerEntry, UsageRecord } from "../domain/usage";

export class SupportStore {
  readonly customers = new Map<string, Customer>();
  readonly issues = new Map<string, Issue>();
  readonly conversations = new Map<string, Conversation>();
  readonly aiResponses: AIResponse[] = [];
  readonly proposedActions = new Map<string, ProposedAction>();
  readonly approvals: HumanApproval[] = [];
  readonly executions: AIExecution[] = [];
  readonly takeovers: HumanTakeover[] = [];
  readonly confirmations: CustomerConfirmation[] = [];
  readonly closures: ConversationClosure[] = [];
  readonly reopenings: IssueReopening[] = [];
  readonly notifications = new Map<string, ConversationClosedNotification>();
  readonly deliveries: NotificationDelivery[] = [];
  readonly usageRecords: UsageRecord[] = [];
  readonly usageLedgerEntries: UsageLedgerEntry[] = [];

  getCustomer(id: string): Customer {
    const c = this.customers.get(id);
    if (!c) throw notFound("Customer", id);
    return c;
  }

  getIssue(id: string): Issue {
    const i = this.issues.get(id);
    if (!i) throw notFound("Issue", id);
    return i;
  }

  getConversation(id: string): Conversation {
    const c = this.conversations.get(id);
    if (!c) throw notFound("Conversation", id);
    return c;
  }

  getProposedAction(id: string): ProposedAction {
    const a = this.proposedActions.get(id);
    if (!a) throw notFound("Proposed action", id);
    return a;
  }

  aiResponsesFor(conversationId: string): AIResponse[] {
    return this.aiResponses.filter((r) => r.conversationId === conversationId);
  }

  actionsFor(conversationId: string): ProposedAction[] {
    return [...this.proposedActions.values()].filter((a) => a.conversationId === conversationId);
  }

  latestClosure(conversationId: string): ConversationClosure | undefined {
    return this.closures.filter((c) => c.conversationId === conversationId).at(-1);
  }

  latestClosureNotification(issueId: string): ConversationClosedNotification | undefined {
    return [...this.notifications.values()].filter((n) => n.issueId === issueId).at(-1);
  }
}
