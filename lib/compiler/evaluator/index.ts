/**
 * Independent expected-value evaluator.
 * Inputs: approved policy rules, structured actions, non-billing domain evidence.
 * Never: application usage records/metering decisions, Stripe results, LLM-guessed amounts.
 * Undecided dimensions are evaluated under every supported value; if the outcome differs, the
 * expectation is not determinate and names the dimensions it depends on.
 */
import type { PolicyRules } from "../policy";
import { ruleDimensions } from "../policy";
import { evaluateCreditStack } from "./creditstack";
import { evaluateReportFlow } from "./reportflow";
import { evaluateResolveAI } from "./resolveai";
import type { ChargeComponents, ConcreteRules, DomainEvidence, Expectation, UnitEvaluation } from "./types";

export type { Expectation, DomainEvidence, ChargeComponents } from "./types";

/** Enumerable domains of non-numeric dimensions. */
const DOMAINS: Record<string, unknown[]> = {
  billableUnit_reportflow: ["original_successful_request", "successful_execution"],
  billableUnit_resolveai: ["issue", "resolution_episode"],
  duplicateNotifications: ["not_billable"],
  duplicateClosures: ["not_billable"],
  eligibilityTime: ["event_time", "delivery_time"],
  creditUnit: ["successful_page", "processing_attempt"],
};
const BOOL = [true, false];

function domainOf(kind: string, name: string, current: unknown): unknown[] | null {
  if (typeof current === "boolean") return BOOL;
  if (name === "billableUnit") return DOMAINS[`billableUnit_${kind}`];
  if (DOMAINS[name]) return DOMAINS[name];
  if (["confirmedAutonomous", "approvedAIExecution", "assumedResolutionAfterSilence", "humanTakeover", "agentClosedAfterAIAnswer", "reopenWithinWindowVoids", "failedAttemptsConsume", "automaticRetriesConsume"].includes(name)) return BOOL;
  return null; // numeric: not enumerable
}

export function chargesFor(rules: ConcreteRules, kind: string, units: number): ChargeComponents {
  if (kind === "creditstack") {
    const fixed = Number(rules.fixedFeeCents);
    const included = Number(rules.includedUnitsPerPeriod);
    const overageUnits = Math.max(0, units - included);
    const usage = overageUnits * Number(rules.overageUnitCents);
    return { currency: "usd", fixedFeeCents: fixed, includedUnits: Math.min(units, included), overageUnits, usageCents: usage, totalCents: fixed + usage };
  }
  const usage = units * Number(rules.unitPriceCents);
  return { currency: "usd", fixedFeeCents: 0, includedUnits: 0, overageUnits: units, usageCents: usage, totalCents: usage };
}

function evaluateConcrete(kind: string, rules: ConcreteRules, actions: readonly Record<string, unknown>[], evidence: DomainEvidence): UnitEvaluation {
  if (kind === "reportflow") return evaluateReportFlow(rules, actions);
  if (kind === "resolveai") return evaluateResolveAI(rules, actions);
  if (kind === "creditstack") return evaluateCreditStack(rules, evidence);
  throw new Error(`no evaluator for ${kind}`);
}

export function evaluate(rules: PolicyRules, actions: readonly unknown[], evidence: DomainEvidence): Expectation {
  const kind = rules.kind;
  const base: ConcreteRules = Object.fromEntries(ruleDimensions(rules).map(([k, d]) => [k, d.value]));
  const undecided = ruleDimensions(rules).filter(([, d]) => d.value === "undecided").map(([k]) => k);

  // Price dimensions must be decided to compute charges.
  const priceDims = kind === "creditstack" ? ["fixedFeeCents", "includedUnitsPerPeriod", "overageUnitCents"] : ["unitPriceCents"];
  const missingPrice = priceDims.filter((d) => base[d] === "undecided");

  const enumerable = undecided.filter((d) => domainOf(kind, d, base[d]) !== null);
  let variants: ConcreteRules[] = [base];
  for (const d of enumerable) variants = variants.flatMap((v) => (domainOf(kind, d, v[d]) ?? []).map((val) => ({ ...v, [d]: val })));

  const results = variants.map((v) => ({ v, r: evaluateConcrete(kind, v, actions as Record<string, unknown>[], evidence) }));
  const first = results[0].r;
  const zero = chargesFor({ ...base, unitPriceCents: 0, fixedFeeCents: 0, overageUnitCents: 0, includedUnitsPerPeriod: 0 }, kind, 0);
  const charges = missingPrice.length ? zero : chargesFor(base, kind, first.units);

  const indeterminate = results.find((x) => x.r.indeterminate);
  if (indeterminate)
    return { determinate: false, reason: indeterminate.r.indeterminate, units: first.units, unitsByStep: first.unitsByStep, charges, explanation: first.explanation, dependsOn: undecided, variantsEvaluated: results.length };

  const differing = results.some((x) => x.r.units !== first.units);
  if (differing) {
    const dependsOn = enumerable.filter((d) => results.some((x) => results.some((y) => x.v[d] !== y.v[d] && x.r.units !== y.r.units && enumerable.every((o) => o === d || x.v[o] === y.v[o]))));
    return {
      determinate: false,
      reason: `expected units depend on undecided dimension(s): ${dependsOn.join(", ") || enumerable.join(", ")}`,
      units: first.units,
      unitsByStep: first.unitsByStep,
      charges,
      explanation: results.map((x) => `${enumerable.map((d) => `${d}=${String(x.v[d])}`).join(", ")} → ${x.r.units} unit(s)`),
      dependsOn: dependsOn.length ? dependsOn : enumerable,
      variantsEvaluated: results.length,
    };
  }
  if (missingPrice.length)
    return { determinate: false, reason: `price dimension(s) undecided: ${missingPrice.join(", ")}`, units: first.units, unitsByStep: first.unitsByStep, charges, explanation: first.explanation, dependsOn: missingPrice, variantsEvaluated: results.length };

  return { determinate: true, units: first.units, unitsByStep: first.unitsByStep, charges, explanation: first.explanation, dependsOn: [], variantsEvaluated: results.length };
}

/** Domain evidence from a runner trace (non-billing parts only). */
export function domainEvidenceFromTrace(trace: {
  events: DomainEvidence["events"];
  steps: ReadonlyArray<{ index: number; transitions: ReadonlyArray<{ entityType: string; entityId: string; from: string | null; to: string }> }>;
}): DomainEvidence {
  return {
    events: trace.events.map((e) => ({ type: e.type, subject: e.subject, attributes: e.attributes, causedByStep: e.causedByStep, at: e.at })),
    transitions: trace.steps.flatMap((s) => s.transitions.map((t) => ({ entityType: t.entityType, entityId: t.entityId, from: t.from, to: t.to, step: s.index }))),
  };
}
