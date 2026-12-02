import type { z } from "zod";
import type {
  ActionDescriptor,
  ActivityEntry,
  ExecutionCompletedNotification,
  IdGenerator,
  NotificationDelivery,
  UsageLedgerEntry,
  UsageRecord,
} from "@/demo-repositories/reportflow/revisions/v1.0.0/src/index";
import type { AppInstance, SampleAppRevision, SimulatedClock } from "../types";

/**
 * Structural view of the ReportFlow public API used by the runner.
 * (Each revision is a separate source tree, so class types are not nominally shared.)
 */
interface ReportFlowRevisionModule {
  ReportFlowAction: z.ZodType;
  actionCatalog: readonly ActionDescriptor[];
  createSequentialIds(): IdGenerator;
  createReportFlow(options: { clock: SimulatedClock; ids: IdGenerator }): {
    api: { dispatch(action: unknown): Record<string, string | number> };
    activity: { list(): readonly ActivityEntry[] };
    ledger: { records(): readonly UsageRecord[]; entries(): readonly UsageLedgerEntry[] };
    store: {
      customers: Map<string, unknown>;
      requests: Map<string, unknown>;
      executions: Map<string, unknown>;
      artifacts: Map<string, unknown>;
      notifications: Map<string, ExecutionCompletedNotification>;
      deliveries: NotificationDelivery[];
    };
  };
}

export function reportFlowRevision(ref: string, mod: ReportFlowRevisionModule): SampleAppRevision {
  return {
    repoId: "reportflow",
    ref,
    sourceRoot: `demo-repositories/reportflow/revisions/${ref}`,
    actionSchema: mod.ReportFlowAction,
    actionCatalog: mod.actionCatalog,
    create({ clock }): AppInstance {
      const app = mod.createReportFlow({ clock, ids: mod.createSequentialIds() });
      return {
        dispatch: (action) => app.api.dispatch(action),
        transitions: () =>
          app.activity.list().map((e) => ({ entityType: e.entityType, entityId: e.entityId, from: e.from, to: e.to, at: e.at })),
        notifications: () =>
          app.store.deliveries.map((d) => {
            const n = app.store.notifications.get(d.notificationId)!;
            return {
              notificationId: n.notificationId,
              deliveryId: d.deliveryId,
              deliveryAttempt: d.attempt,
              subject: { type: "report_execution", id: n.executionId },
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
            source: { type: r.sourceType, id: r.sourceId },
            related: { requestId: r.requestId, executionId: r.executionId, notificationId: r.notificationId, deliveryId: r.deliveryId },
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
        snapshot: () => ({
          customers: [...app.store.customers.values()],
          requests: [...app.store.requests.values()],
          executions: [...app.store.executions.values()],
          artifacts: [...app.store.artifacts.values()],
          notifications: [...app.store.notifications.values()],
          deliveries: [...app.store.deliveries],
        }),
      };
    },
  };
}
