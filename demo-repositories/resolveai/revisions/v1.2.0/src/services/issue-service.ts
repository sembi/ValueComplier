import type { ActivityLog } from "../activity/activity-log";
import { CUSTOMER } from "../domain/actor";
import { conflict, validationFailed } from "../domain/errors";
import { assertIssueTransition, type Issue, type IssueChannel } from "../domain/issue";
import type { IssueReopening } from "../domain/issue-reopening";
import { hoursBetween, type Clock } from "../platform/clock";
import type { IdGenerator } from "../platform/ids";
import type { SupportStore } from "../store/in-memory-store";
import type { ConversationService } from "./conversation-service";

export class IssueService {
  constructor(
    private readonly store: SupportStore,
    private readonly conversations: ConversationService,
    private readonly activity: ActivityLog,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  open(customerId: string, subject: string, channel: IssueChannel): Issue {
    this.store.getCustomer(customerId);
    if (!subject.trim()) throw validationFailed("Issue subject is required");
    const issue: Issue = {
      id: this.ids.next("iss"),
      customerId,
      subject: subject.trim(),
      channel,
      status: "open",
      conversationId: "",
      openedAt: this.clock.now(),
      reopenCount: 0,
    };
    this.store.issues.set(issue.id, issue);
    this.activity.record("issue", issue.id, null, issue.status, CUSTOMER);
    issue.conversationId = this.conversations.start(issue, issue.subject).id;
    return issue;
  }

  /** The end customer reopens a closed issue while the reopen window is still running. */
  reopen(issueId: string, reason: string): IssueReopening {
    const issue = this.store.getIssue(issueId);
    if (issue.status === "archived") throw conflict(`Issue ${issue.id} is archived; please open a new issue`);
    if (!reason.trim()) throw validationFailed("A reason is required to reopen an issue");
    assertIssueTransition(issue, "open");
    const conversation = this.store.getConversation(issue.conversationId);
    const closure = this.store.latestClosure(conversation.id);
    if (!closure) throw conflict(`Issue ${issue.id} has no closure to reopen`);
    const now = this.clock.now();
    const reopening: IssueReopening = {
      id: this.ids.next("rop"),
      issueId: issue.id,
      closureId: closure.id,
      reason: reason.trim(),
      hoursSinceClosure: Math.round(hoursBetween(closure.closedAt, now) * 100) / 100,
      at: now,
    };
    this.store.reopenings.push(reopening);
    this.activity.record("issue", issue.id, issue.status, "open", CUSTOMER);
    issue.status = "open";
    issue.reopenCount += 1;
    delete issue.reopenDeadline;
    this.conversations.addMessage(conversation, CUSTOMER, reason);
    this.conversations.reopen(conversation);
    return reopening;
  }
}
