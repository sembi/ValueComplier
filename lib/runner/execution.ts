import { createSimulatedClock } from "./clock";
import { getRevision } from "./registry";
import type { DomainEventTrace, ExecutionTrace, SampleAppRevision, StepTrace, TracedEvent, TracedUsage } from "./types";

export interface ExecuteOptions {
  simulationStart?: string;
  /** Simulated time between consecutive actions. */
  stepMs?: number;
}

/**
 * Executes a scenario's actions against one application revision, deterministically.
 * Input: actions only. No expected values or commercial policy are accepted.
 */
export function executeScenario(
  repoId: string,
  ref: string,
  actions: readonly unknown[],
  options: ExecuteOptions = {},
): ExecutionTrace {
  return executeOnRevision(getRevision(repoId, ref), actions, options);
}

export function executeOnRevision(
  revision: SampleAppRevision,
  actions: readonly unknown[],
  options: ExecuteOptions = {},
): ExecutionTrace {
  const base = { repoId: revision.repoId, ref: revision.ref, sourceRoot: revision.sourceRoot };

  // Reject unsupported actions before anything runs.
  for (let i = 0; i < actions.length; i++) {
    const parsed = revision.actionSchema.safeParse(actions[i]);
    if (!parsed.success) {
      return {
        ...base,
        status: "rejected",
        rejection: { step: i, reason: `unsupported action: ${parsed.error.issues.map((x) => x.message).join("; ")}` },
        steps: [],
        usage: [],
        events: [],
        finalState: null,
      };
    }
  }

  const clock = createSimulatedClock(options.simulationStart);
  const stepMs = options.stepMs ?? 60_000;
  const app = revision.create({ clock });
  const steps: StepTrace[] = [];
  const usage: TracedUsage[] = [];
  const events: TracedEvent[] = [];
  const seenEvents = new Set<string>();
  const newEvents = (): DomainEventTrace[] => {
    const fresh = (app.events?.() ?? []).filter((e) => !seenEvents.has(e.id));
    for (const e of fresh) seenEvents.add(e.id);
    return fresh;
  };

  for (let i = 0; i < actions.length; i++) {
    clock.advance(stepMs);
    const before = {
      t: app.transitions().length,
      n: app.notifications().length,
      u: app.usage().length,
      l: app.ledger().length,
    };
    const action = actions[i];
    const type = String((action as { type?: unknown }).type);
    try {
      const facts = app.dispatch(action);
      const stepUsage = app.usage().slice(before.u);
      const stepEvents = newEvents();
      steps.push({
        index: i,
        action,
        ok: true,
        facts,
        transitions: app.transitions().slice(before.t),
        notifications: app.notifications().slice(before.n),
        usage: stepUsage,
        ledger: app.ledger().slice(before.l),
        events: stepEvents,
      });
      for (const u of stepUsage) usage.push({ ...u, causedByStep: i, causedByAction: type });
      for (const e of stepEvents) events.push({ ...e, causedByStep: i, causedByAction: type });
    } catch (e) {
      const err = e as { code?: string; message?: string };
      steps.push({
        index: i,
        action,
        ok: false,
        error: { code: err.code ?? "error", message: err.message ?? String(e) },
        transitions: app.transitions().slice(before.t),
        notifications: app.notifications().slice(before.n),
        usage: app.usage().slice(before.u),
        ledger: app.ledger().slice(before.l),
        events: newEvents(),
      });
      return {
        ...base,
        status: "rejected",
        rejection: { step: i, reason: `${err.code ?? "error"}: ${err.message ?? String(e)}` },
        steps,
        usage,
        events,
        finalState: app.snapshot(),
      };
    }
  }

  return { ...base, status: "completed", steps, usage, events, finalState: app.snapshot() };
}

/** Total quantity emitted by the application, per customer. */
export function usageByCustomer(trace: ExecutionTrace): Map<string, number> {
  const m = new Map<string, number>();
  for (const u of trace.usage) m.set(u.customerId, (m.get(u.customerId) ?? 0) + u.quantity);
  return m;
}
