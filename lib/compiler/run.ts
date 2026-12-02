/**
 * Application-level execution of an approved acceptance scenario.
 * The runner receives only the scenario's actions — never the policy, expected units or charges.
 * The independent evaluator then derives the expectation, and the application's own usage is
 * compared immediately (Stripe verification happens separately, see billing.ts).
 */
import { executeOnRevision } from "../runner/execution";
import { getRevision } from "../runner/registry";
import { assessVerifiability } from "./capabilities";
import { chargesFor, domainEvidenceFromTrace, evaluate, type ChargeComponents, type Expectation } from "./evaluator";
import { ruleDimensions, type CommercialPolicy } from "./policy";

export interface AcceptanceScenario {
  id: string;
  title: string;
  plainEnglish: string;
  purpose: "normal" | "ambiguous" | "failure_recovery" | "boundary" | "duplicate_delivery" | "distinguishing";
  origin: "ai_generated" | "user_authored";
  relatedFinding?: number;
  actions: Array<Record<string, unknown>>;
}

export type AppVerdict =
  | "passed"
  | "application_overbilling"
  | "application_underbilling"
  | "incorrect_consumption_no_monetary_discrepancy"
  | "inconclusive"
  | "unsupported_policy"
  | "scenario_unsupported_on_revision";

export interface AppLevelResult {
  scenarioId: string;
  scenarioTitle: string;
  origin: AcceptanceScenario["origin"];
  repository: string;
  revision: string;
  policy: { policyId: string; version: number; hash: string };
  verdict: AppVerdict;
  reason?: string;
  expected?: Expectation;
  app?: {
    units: number;
    charges?: ChargeComponents;
    unitsByStep: Record<number, number>;
    usage: Array<{ usageKey: string; quantity: number; causedByStep: number; causedByAction: string }>;
  };
  /** Steps where the application's usage differs from the expectation. */
  discrepancies: Array<{ step: number; action: string; expectedUnits: number; appUnits: number }>;
  trace?: { steps: number; events: number; notificationDeliveries: number; status: string };
}

export function assessExecutability(policy: CommercialPolicy, revision: string): { executable: boolean; reason?: string; verdict?: AppVerdict } {
  if (policy.status !== "approved" || !policy.hash) return { executable: false, reason: "policy is not approved", verdict: "unsupported_policy" };
  const v = assessVerifiability(policy.rules, policy.repository, revision);
  if (v.status !== "verifiable") return { executable: false, reason: `not verifiable: ${v.missingInstrumentation.join("; ")}`, verdict: "unsupported_policy" };
  return { executable: true };
}

function concreteRules(policy: CommercialPolicy): Record<string, unknown> {
  return Object.fromEntries(ruleDimensions(policy.rules).map(([k, d]) => [k, d.value]));
}

export function priceDecided(policy: CommercialPolicy): boolean {
  const r = concreteRules(policy);
  const dims = policy.rules.kind === "creditstack" ? ["fixedFeeCents", "includedUnitsPerPeriod", "overageUnitCents"] : ["unitPriceCents"];
  return dims.every((d) => r[d] !== "undecided");
}

export function chargesAtPolicyPrice(policy: CommercialPolicy, units: number): ChargeComponents | undefined {
  return priceDecided(policy) ? chargesFor(concreteRules(policy), policy.rules.kind, units) : undefined;
}

export function executeAppLevel(policy: CommercialPolicy, scenario: AcceptanceScenario, revision: string): AppLevelResult {
  const base = {
    scenarioId: scenario.id,
    scenarioTitle: scenario.title,
    origin: scenario.origin,
    repository: policy.repository,
    revision,
    policy: { policyId: policy.policyId, version: policy.version, hash: policy.hash ?? "" },
    discrepancies: [] as AppLevelResult["discrepancies"],
  };
  const exec = assessExecutability(policy, revision);
  if (!exec.executable) return { ...base, verdict: exec.verdict!, reason: exec.reason };

  const rev = getRevision(policy.repository, revision);
  for (let i = 0; i < scenario.actions.length; i++) {
    const parsed = rev.actionSchema.safeParse(scenario.actions[i]);
    if (!parsed.success)
      return { ...base, verdict: "scenario_unsupported_on_revision", reason: `action ${i} is not supported by ${policy.repository}@${revision}: ${parsed.error.issues.map((x) => x.message).join("; ")}` };
  }
  const trace = executeOnRevision(rev, scenario.actions);
  const traceSummary = {
    steps: trace.steps.length,
    events: trace.events.length,
    notificationDeliveries: trace.steps.reduce((n, s) => n + s.notifications.length, 0),
    status: trace.status,
  };
  if (trace.status !== "completed")
    return { ...base, verdict: "scenario_unsupported_on_revision", reason: `the application rejected the scenario at step ${trace.rejection?.step}: ${trace.rejection?.reason}`, trace: traceSummary };

  const expected = evaluate(policy.rules, scenario.actions, domainEvidenceFromTrace(trace));
  const appUnits = trace.usage.reduce((a, u) => a + u.quantity, 0);
  const appByStep: Record<number, number> = {};
  for (const u of trace.usage) appByStep[u.causedByStep] = (appByStep[u.causedByStep] ?? 0) + u.quantity;
  const app = {
    units: appUnits,
    charges: chargesAtPolicyPrice(policy, appUnits),
    unitsByStep: appByStep,
    usage: trace.usage.map((u) => ({ usageKey: u.usageKey, quantity: u.quantity, causedByStep: u.causedByStep, causedByAction: u.causedByAction })),
  };
  const steps = [...new Set([...Object.keys(appByStep), ...Object.keys(expected.unitsByStep)].map(Number))].sort((a, b) => a - b);
  const discrepancies = steps
    .filter((s) => (appByStep[s] ?? 0) !== (expected.unitsByStep[s] ?? 0))
    .map((s) => ({ step: s, action: String(scenario.actions[s]?.type), expectedUnits: expected.unitsByStep[s] ?? 0, appUnits: appByStep[s] ?? 0 }));

  let verdict: AppVerdict;
  let reason: string | undefined;
  if (!expected.determinate) {
    verdict = "inconclusive";
    reason = expected.reason;
  } else if (appUnits === expected.units) verdict = "passed";
  else if (app.charges && app.charges.totalCents === expected.charges.totalCents) {
    verdict = "incorrect_consumption_no_monetary_discrepancy";
    reason = `application consumed ${appUnits} unit(s), policy expects ${expected.units}; the charge is identical (${expected.charges.totalCents} cents)`;
  } else if (appUnits > expected.units) verdict = "application_overbilling";
  else verdict = "application_underbilling";

  return { ...base, verdict, ...(reason ? { reason } : {}), expected, app, discrepancies, trace: traceSummary };
}
