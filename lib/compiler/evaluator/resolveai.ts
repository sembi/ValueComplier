/**
 * ResolveAI expectation from scenario intent (actions) and the approved policy.
 * Own model (adapted from the benchmark evaluator design, not the application): attribution is
 * snapshotted at resolution time; silence is measured on the evaluator's own clock (advance_clock
 * hours only); reopenings within the verification window void the latest resolution;
 * delivery_time re-judges a redelivered resolution with the facts at delivery.
 */
import type { ConcreteRules, UnitEvaluation } from "./types";

type A = Record<string, unknown>;
type Attribution = "ai" | "ai_with_approval" | "human" | "none";

interface Resolution {
  kind: "confirmed" | "agent_closed" | "silence";
  at: number;
  step: number;
  attribution: Attribution;
  voided: boolean;
  deliveries: Array<{ step: number; attribution: Attribution }>;
}
interface IssueModel {
  aiAnswered: boolean;
  approvedExecution: boolean;
  takenOver: boolean;
  awaitingCustomerSince: { at: number; step: number } | null;
  resolutions: Resolution[];
}

export function evaluateResolveAI(r: ConcreteRules, actions: readonly A[]): UnitEvaluation {
  const explanation: string[] = [];
  const silenceRelevant = r.assumedResolutionAfterSilence === true;
  if (silenceRelevant && r.silenceHours === "undecided") return { units: 0, unitsByStep: {}, explanation, indeterminate: "silenceHours is undecided" };
  const reopenRelevant = r.reopenWithinWindowVoids === true;
  if (reopenRelevant && r.verificationWindowHours === "undecided")
    return { units: 0, unitsByStep: {}, explanation, indeterminate: "verificationWindowHours is undecided" };
  const silenceHours = typeof r.silenceHours === "number" ? r.silenceHours : Number.POSITIVE_INFINITY;
  const windowHours = typeof r.verificationWindowHours === "number" ? r.verificationWindowHours : 0;

  let t = 0;
  const issues = new Map<string, IssueModel>();
  const issueOfAction = new Map<string, string>();
  const get = (ref: unknown) => issues.get(String(ref));
  // No prior AI answer and no AI-executed approved action → never AI-attributable (even after a takeover).
  const attribution = (m: IssueModel): Attribution =>
    !m.aiAnswered && !m.approvedExecution ? "none" : m.takenOver ? "human" : m.approvedExecution ? "ai_with_approval" : "ai";
  const resolve = (m: IssueModel, kind: Resolution["kind"], at: number, step: number) => {
    m.resolutions.push({ kind, at, step, attribution: attribution(m), voided: false, deliveries: [] });
    m.awaitingCustomerSince = null;
  };

  actions.forEach((a, step) => {
    const m = a.issue !== undefined ? get(a.issue) : undefined;
    switch (a.type) {
      case "open_issue":
        issues.set(String(a.issue), { aiAnswered: false, approvedExecution: false, takenOver: false, awaitingCustomerSince: null, resolutions: [] });
        break;
      case "ai_respond":
        if (m && a.outcome === "answered") {
          m.aiAnswered = true;
          if (!m.takenOver) m.awaitingCustomerSince = { at: t, step };
        }
        break;
      case "propose_action":
        issueOfAction.set(String(a.action), String(a.issue));
        if (m) m.awaitingCustomerSince = null;
        break;
      case "execute_action": {
        const im = get(issueOfAction.get(String(a.action)));
        if (im) {
          im.approvedExecution = true;
          im.awaitingCustomerSince = { at: t, step };
        }
        break;
      }
      case "customer_message":
        if (m) m.awaitingCustomerSince = null;
        break;
      case "take_over":
        if (m) {
          m.takenOver = true;
          m.awaitingCustomerSince = null;
        }
        break;
      case "confirm_resolution":
        if (m) resolve(m, "confirmed", t, step);
        break;
      case "close_conversation":
        if (m) resolve(m, "agent_closed", t, step);
        break;
      case "reopen_issue":
        if (m) {
          const last = m.resolutions.at(-1);
          if (last && reopenRelevant && t - last.at < windowHours) {
            last.voided = true;
            explanation.push(`step ${step}: reopening ${t - last.at}h after resolution (step ${last.step}) voids it`);
          }
          m.awaitingCustomerSince = null;
        }
        break;
      case "redeliver_notification":
        if (m) m.resolutions.at(-1)?.deliveries.push({ step, attribution: attribution(m) });
        break;
      case "advance_clock": {
        const to = t + Number(a.hours);
        if (Number.isFinite(silenceHours))
          for (const im of issues.values())
            if (im.awaitingCustomerSince && to - im.awaitingCustomerSince.at >= silenceHours) resolve(im, "silence", im.awaitingCustomerSince.at + silenceHours, step);
        t = to;
        break;
      }
    }
  });

  const eligibleWith = (res: Resolution, attr: Attribution): boolean => {
    if (attr === "none") return false;
    if (res.kind === "silence") {
      if (r.assumedResolutionAfterSilence !== true) return false;
      return attr === "ai" || (attr === "ai_with_approval" && r.approvedAIExecution === true);
    }
    if (attr === "human") return r.humanTakeover === true;
    if (res.kind === "agent_closed") return r.agentClosedAfterAIAnswer === true;
    return attr === "ai" ? r.confirmedAutonomous === true : r.approvedAIExecution === true;
  };
  /** Step at which the resolution becomes billable, or null. */
  const billableStep = (res: Resolution): number | null => {
    if (res.voided && reopenRelevant) return null;
    if (eligibleWith(res, res.attribution)) return res.step;
    if (r.eligibilityTime === "delivery_time") for (const d of res.deliveries) if (eligibleWith(res, d.attribution)) return d.step;
    return null;
  };

  const unitsByStep: Record<number, number> = {};
  let indeterminate: string | undefined;
  for (const [ref, m] of issues) {
    const billable = m.resolutions.map((res) => ({ res, step: billableStep(res) })).filter((x) => x.step !== null) as Array<{ res: Resolution; step: number }>;
    const counted = r.billableUnit === "resolution_episode" ? billable : billable.slice(0, 1);
    for (const { res, step } of counted) {
      unitsByStep[step] = (unitsByStep[step] ?? 0) + 1;
      explanation.push(`issue ${ref}: +1 at step ${step} — ${res.kind} resolution, attribution ${res.attribution}${step !== res.step ? " (eligible at redelivery)" : ""}`);
      if (reopenRelevant && t - res.at < windowHours) indeterminate = `verification window for issue ${ref} is still open at scenario end`;
    }
    if (billable.length === 0)
      explanation.push(`issue ${ref}: +0 — ${m.resolutions.map((x) => `${x.kind}/${x.attribution}${x.voided ? "/voided" : ""}`).join(", ") || "no resolution"}`);
  }
  const units = Object.values(unitsByStep).reduce((x, y) => x + y, 0);
  return { units, unitsByStep, explanation, ...(indeterminate ? { indeterminate } : {}) };
}
