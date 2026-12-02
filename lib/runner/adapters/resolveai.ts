import type { z } from "zod";
import type {
  ActionDescriptor,
  ActivityEntry,
  Actor,
  AIExecution,
  AIResponse,
  ConversationClosedNotification,
  ConversationClosure,
  CustomerConfirmation,
  HumanApproval,
  HumanTakeover,
  IdGenerator,
  IssueReopening,
  NotificationDelivery,
  ProposedAction,
  UsageLedgerEntry,
  UsageRecord,
} from "@/demo-repositories/resolveai/revisions/v1.2.0/src/index";
import type { AppInstance, DomainEventTrace, SampleAppRevision, SimulatedClock } from "../types";

/** Structural view of the ResolveAI public API used by the runner (types from the newest revision, a superset). */
interface ResolveAIRevisionModule {
  SupportAction: z.ZodType;
  actionCatalog: readonly ActionDescriptor[];
  createSequentialIds(): IdGenerator;
  createResolveAI(options: { clock: SimulatedClock; ids: IdGenerator }): {
    api: { dispatch(action: unknown): Record<string, string | number> };
    activity: { list(): readonly ActivityEntry[] };
    ledger: { records(): readonly UsageRecord[]; entries(): readonly UsageLedgerEntry[] };
    store: {
      customers: Map<string, unknown>;
      issues: Map<string, unknown>;
      conversations: Map<string, unknown>;
      aiResponses: AIResponse[];
      proposedActions: Map<string, ProposedAction>;
      approvals: HumanApproval[];
      executions: AIExecution[];
      takeovers: HumanTakeover[];
      confirmations: CustomerConfirmation[];
      closures: ConversationClosure[];
      reopenings: IssueReopening[];
      notifications: Map<string, ConversationClosedNotification>;
      deliveries: NotificationDelivery[];
    };
  };
}

const actorLabel = (a: Actor): string =>
  a.type === "agent" ? `agent:${a.agentId}` : a.type === "system" ? `system:${a.process}` : a.type;

export function resolveAIRevision(ref: string, mod: ResolveAIRevisionModule): SampleAppRevision {
  return {
    repoId: "resolveai",
    ref,
    sourceRoot: `demo-repositories/resolveai/revisions/${ref}`,
    actionSchema: mod.SupportAction,
    actionCatalog: mod.actionCatalog,
    create({ clock }): AppInstance {
      const app = mod.createResolveAI({ clock, ids: mod.createSequentialIds() });
      const s = app.store;
      return {
        dispatch: (action) => app.api.dispatch(action),
        transitions: () =>
          app.activity.list().map((e) => ({ entityType: e.entityType, entityId: e.entityId, from: e.from, to: e.to, at: e.at, actor: e.actor })),
        notifications: () =>
          s.deliveries.map((d) => {
            const n = s.notifications.get(d.notificationId)!;
            return {
              notificationId: n.notificationId,
              deliveryId: d.deliveryId,
              deliveryAttempt: d.attempt,
              subject: { type: "conversation_closure", id: n.closureId },
              outcome: n.reason,
              deliveredAt: d.deliveredAt,
            };
          }),
        usage: () =>
          app.ledger.records().map((r) => ({
            usageId: r.id,
            usageKey: r.usageKey,
            meter: r.meter,
            quantity: r.quantity,
            customerId: r.customerId,
            source: { type: r.sourceType, id: r.sourceId },
            related: {
              issueId: r.issueId,
              conversationId: r.conversationId,
              triggerType: r.trigger.type,
              triggerId: r.trigger.id,
              ...(r.trigger.deliveryId ? { deliveryId: r.trigger.deliveryId } : {}),
            },
            reason: r.description,
            occurredAt: r.recordedAt,
          })),
        ledger: () =>
          app.ledger.entries().map((e) => ({
            usageKey: e.usageKey,
            outcome: e.outcome,
            usageId: e.usageRecordId,
            trigger: { type: e.trigger.type, id: e.trigger.id, ...(e.trigger.deliveryId ? { deliveryId: e.trigger.deliveryId } : {}) },
            at: e.at,
          })),
        events: () => {
          const ev: DomainEventTrace[] = [
            ...s.aiResponses.map((r) => ({
              id: r.id, type: "ai.response", actor: "ai", subject: { type: "conversation", id: r.conversationId },
              attributes: { outcome: r.outcome }, at: r.at,
            })),
            ...[...s.proposedActions.values()].map((p) => ({
              id: p.id, type: "ai.action_proposed", actor: "ai", subject: { type: "conversation", id: p.conversationId },
              attributes: { kind: p.kind }, at: p.proposedAt,
            })),
            ...s.approvals.map((a) => ({
              id: a.id, type: "agent.approval_decision", actor: `agent:${a.agentId}`, subject: { type: "proposed_action", id: a.proposedActionId },
              attributes: { decision: a.decision }, at: a.at,
            })),
            ...s.executions.map((x) => ({
              id: x.id, type: "ai.action_executed", actor: "ai", subject: { type: "proposed_action", id: x.proposedActionId },
              attributes: { approvalId: x.approvalId, result: x.result }, at: x.at,
            })),
            ...s.takeovers.map((t) => ({
              id: t.id, type: "agent.takeover", actor: `agent:${t.agentId}`, subject: { type: "conversation", id: t.conversationId },
              attributes: {}, at: t.at,
            })),
            ...s.confirmations.map((c) => ({
              id: c.id, type: "customer.confirmed_resolution", actor: "customer", subject: { type: "issue", id: c.issueId },
              attributes: { conversationId: c.conversationId }, at: c.at,
            })),
            ...s.closures.map((c) => ({
              id: c.id, type: "conversation.closed", actor: actorLabel(c.closedBy), subject: { type: "conversation", id: c.conversationId },
              attributes: { issueId: c.issueId, reason: c.reason, handler: c.handler, aiAnswerCount: c.aiAnswerCount, executedActionCount: c.executedActionCount },
              at: c.closedAt,
            })),
            ...s.reopenings.map((r) => ({
              id: r.id, type: "issue.reopened", actor: "customer", subject: { type: "issue", id: r.issueId },
              attributes: { closureId: r.closureId, hoursSinceClosure: r.hoursSinceClosure }, at: r.at,
            })),
          ];
          return ev.sort((a, b) => a.at.localeCompare(b.at));
        },
        snapshot: () => ({
          customers: [...s.customers.values()],
          issues: [...s.issues.values()],
          conversations: [...s.conversations.values()],
          proposedActions: [...s.proposedActions.values()],
          closures: [...s.closures],
          reopenings: [...s.reopenings],
          notifications: [...s.notifications.values()],
          deliveries: [...s.deliveries],
        }),
      };
    },
  };
}
