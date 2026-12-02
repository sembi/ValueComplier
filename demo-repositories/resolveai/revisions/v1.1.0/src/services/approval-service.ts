import type { ActivityLog } from "../activity/activity-log";
import { agent } from "../domain/actor";
import { validationFailed } from "../domain/errors";
import type { HumanApproval } from "../domain/human-approval";
import { assertProposedActionTransition } from "../domain/proposed-action";
import type { Clock } from "../platform/clock";
import type { IdGenerator } from "../platform/ids";
import type { SupportStore } from "../store/in-memory-store";
import type { ConversationService } from "./conversation-service";

/** Agents review actions proposed by the AI. Approving lets the AI carry the action out. */
export class ApprovalService {
  constructor(
    private readonly store: SupportStore,
    private readonly conversations: ConversationService,
    private readonly activity: ActivityLog,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  approve(actionId: string, agentId: string): HumanApproval {
    return this.decide(actionId, agentId, "approved");
  }

  decline(actionId: string, agentId: string, reason: string): HumanApproval {
    if (!reason.trim()) throw validationFailed("A reason is required when declining");
    return this.decide(actionId, agentId, "declined", reason.trim());
  }

  private decide(actionId: string, agentId: string, decision: "approved" | "declined", reason?: string): HumanApproval {
    const action = this.store.getProposedAction(actionId);
    const conversation = this.store.getConversation(action.conversationId);
    assertProposedActionTransition(action, decision);
    const by = agent(agentId);
    this.activity.record("proposed_action", action.id, action.status, decision, by);
    action.status = decision;
    const approval: HumanApproval = {
      id: this.ids.next("apr"),
      proposedActionId: action.id,
      agentId,
      decision,
      ...(reason ? { reason } : {}),
      at: this.clock.now(),
    };
    this.store.approvals.push(approval);
    this.conversations.transition(conversation, "awaiting_ai", by);
    this.conversations.touch(conversation);
    return approval;
  }
}
