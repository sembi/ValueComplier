import type { z } from "zod";
import type {
  ActionDescriptor,
  ActivityEntry,
  IdGenerator,
  NotificationDelivery,
  Page,
  PageProcessedNotification,
  ProcessingAttempt,
  UsageLedgerEntry,
  UsageRecord,
} from "@/demo-repositories/creditstack/revisions/v1.2.0/src/index";
import type { AppInstance, DomainEventTrace, SampleAppRevision, SimulatedClock } from "../types";

/** Structural view of the CreditStack public API used by the runner (types from the newest revision, a superset). */
interface CreditStackRevisionModule {
  ProcessingAction: z.ZodType;
  actionCatalog: readonly ActionDescriptor[];
  createSequentialIds(): IdGenerator;
  createCreditStack(options: { clock: SimulatedClock; ids: IdGenerator }): {
    api: { dispatch(action: unknown): Record<string, string | number> };
    activity: { list(): readonly ActivityEntry[] };
    ledger: { records(): readonly UsageRecord[]; entries(): readonly UsageLedgerEntry[] };
    store: {
      customers: Map<string, unknown>;
      periods: unknown[];
      documents: Map<string, unknown>;
      pages: Map<string, Page>;
      attempts: Map<string, ProcessingAttempt>;
      notifications: Map<string, PageProcessedNotification>;
      deliveries: NotificationDelivery[];
    };
  };
}

export function creditStackRevision(ref: string, mod: CreditStackRevisionModule): SampleAppRevision {
  return {
    repoId: "creditstack",
    ref,
    sourceRoot: `demo-repositories/creditstack/revisions/${ref}`,
    actionSchema: mod.ProcessingAction,
    actionCatalog: mod.actionCatalog,
    create({ clock }): AppInstance {
      const app = mod.createCreditStack({ clock, ids: mod.createSequentialIds() });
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
              subject: { type: "processing_attempt", id: n.attemptId },
              outcome: n.outcome,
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
            source: { type: r.usageKey.split(":")[0], id: r.usageKey.split(":")[1] },
            related: { periodId: r.periodId, documentId: r.documentId, pageId: r.pageId, attemptId: r.attemptId, notificationId: r.notificationId, deliveryId: r.deliveryId },
            reason: r.description,
            occurredAt: r.recordedAt,
          })),
        ledger: () =>
          app.ledger.entries().map((e) => ({
            usageKey: e.usageKey,
            outcome: e.outcome,
            usageId: e.usageRecordId,
            trigger: { notificationId: e.notificationId, deliveryId: e.deliveryId },
            at: e.at,
          })),
        events: (): DomainEventTrace[] =>
          [...s.attempts.values()].map((a) => ({
            id: a.id,
            type: "processing.attempt",
            actor: a.trigger === "manual_retry" ? "customer" : a.trigger === "initial" ? "worker" : `system:${a.trigger}`,
            subject: { type: "page", id: a.pageId },
            attributes: { trigger: a.trigger, status: a.status, attemptNumber: a.attemptNumber, ...(a.failureReason ? { failureReason: a.failureReason } : {}) },
            at: a.startedAt,
          })),
        snapshot: () => ({
          customers: [...s.customers.values()],
          periods: [...s.periods],
          documents: [...s.documents.values()],
          pages: [...s.pages.values()],
          attempts: [...s.attempts.values()],
          notifications: [...s.notifications.values()],
          deliveries: [...s.deliveries],
        }),
      };
    },
  };
}
