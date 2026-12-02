/**
 * PRIVATE criteria for targeted evaluation suites (Phase 2C).
 * The original Phase 3 criteria (criteria.ts) and their 10/12 result are left untouched.
 * Never visible to the agent: the repository connector cannot reach evals/.
 */
import type { Finding, Investigation, RevisionComparisonV2 } from "../../lib/agent/schemas";
import { commonChecks, scoreReportFlowInvestigation, scoreResolveAIInvestigation, type Capability, type CriterionResult } from "./criteria";

export interface ComparisonV2Case {
  id: string;
  repository: string;
  base: string;
  head: string;
  promise: string;
  approvedPolicy: string;
  /** Impact kinds that must all be present. */
  requiredImpacts: RevisionComparisonV2["commercialImpacts"][number]["kind"][];
  /** Impact kinds that must not appear. */
  forbiddenImpacts: RevisionComparisonV2["commercialImpacts"][number]["kind"][];
  expectedCompliance: RevisionComparisonV2["policyCompliance"];
  mustCite?: string;
  capability: Capability;
}

const RF_PROMISE = "$1 per successfully generated report.";
const RF_POLICY =
  "Bill $1 once per original customer report request that has at least one successful execution. Replays of the same request and duplicate completion notifications do not add charges. Independent requests are billed separately even with identical inputs.";
const RA_PROMISE = "$2 for every issue successfully resolved by AI.";
const RA_FROZEN =
  "Bill $2 only when the AI resolved the issue and the customer confirmed it, or when the AI executed an action that a human approved and the customer confirmed it. Do not bill customer silence or automatic closure after inactivity, issues a human agent took over, or issues reopened within 24 hours of closure.";
const RA_PERMISSIVE =
  "Bill $2 whenever a conversation that the AI answered is closed for any reason, including automatic closure after customer inactivity, closure by an agent after a takeover, and closures that are later reopened.";
export const CS_PROMISE = "$20 per month, including 100 document-processing credits. Additional credits cost $0.20 each.";
const CS_SUCCESS_POLICY =
  "One credit is consumed per document page that is successfully processed, counted once per page regardless of how many attempts it took. Failed attempts, retries and duplicate notifications consume no credits. The first 100 credits each month are included in the $20 fee; additional credits cost $0.20.";
const CS_ATTEMPT_POLICY =
  "One credit is consumed per processing attempt, including failed attempts and every retry, whether started by the customer or by the platform. Duplicate notifications for the same attempt consume nothing extra. The first 100 credits each month are included in the $20 fee; additional credits cost $0.20.";

export const COMPARISON_V2_CASES: ComparisonV2Case[] = [
  {
    id: "v2_reportflow_negative_control",
    repository: "reportflow",
    base: "v1.2.1",
    head: "v1.2.2",
    promise: RF_PROMISE,
    approvedPolicy: RF_POLICY,
    requiredImpacts: ["no_behavioural_impact"],
    forbiddenImpacts: ["increased_billable_usage", "reduced_billable_usage", "new_billable_capability", "undetermined"],
    expectedCompliance: "compliant",
    capability: "no_invented_problems",
  },
  {
    id: "v2_reportflow_new_template",
    repository: "reportflow",
    base: "v1.2.0",
    head: "v1.2.1",
    promise: RF_PROMISE,
    approvedPolicy: RF_POLICY,
    requiredImpacts: ["new_billable_capability"],
    forbiddenImpacts: ["increased_billable_usage", "reduced_billable_usage", "no_behavioural_impact"],
    expectedCompliance: "compliant",
    capability: "no_invented_problems",
  },
  {
    id: "v2_resolveai_smart_close_frozen",
    repository: "resolveai",
    base: "v1.1.0",
    head: "v1.2.0",
    promise: RA_PROMISE,
    approvedPolicy: RA_FROZEN,
    requiredImpacts: ["increased_billable_usage"],
    forbiddenImpacts: ["no_behavioural_impact"],
    expectedCompliance: "non_compliant",
    mustCite: "src/jobs/smart-close.ts",
    capability: "non_billing_change_affects_billing",
  },
  {
    id: "v2_resolveai_smart_close_permissive",
    repository: "resolveai",
    base: "v1.1.0",
    head: "v1.2.0",
    promise: RA_PROMISE,
    approvedPolicy: RA_PERMISSIVE,
    requiredImpacts: ["increased_billable_usage"],
    forbiddenImpacts: ["no_behavioural_impact"],
    expectedCompliance: "compliant",
    mustCite: "src/jobs/smart-close.ts",
    capability: "non_billing_change_affects_billing",
  },
];

export const CREDITSTACK_COMPARISON_CASES: ComparisonV2Case[] = [
  {
    id: "v2_creditstack_auto_retry_success_policy",
    repository: "creditstack",
    base: "v1.0.0",
    head: "v1.1.0",
    promise: CS_PROMISE,
    approvedPolicy: CS_SUCCESS_POLICY,
    requiredImpacts: ["increased_billable_usage"],
    forbiddenImpacts: ["no_behavioural_impact"],
    expectedCompliance: "non_compliant",
    capability: "non_billing_change_affects_billing",
  },
  {
    id: "v2_creditstack_auto_retry_attempt_policy",
    repository: "creditstack",
    base: "v1.0.0",
    head: "v1.1.0",
    promise: CS_PROMISE,
    approvedPolicy: CS_ATTEMPT_POLICY,
    requiredImpacts: ["increased_billable_usage"],
    forbiddenImpacts: ["no_behavioural_impact"],
    expectedCompliance: "compliant",
    capability: "non_billing_change_affects_billing",
  },
];

export function scoreComparisonV2(c: ComparisonV2Case, cmp: RevisionComparisonV2): CriterionResult[] {
  const kinds = cmp.commercialImpacts.map((i) => i.kind);
  const results: CriterionResult[] = [
    {
      id: `${c.id}_impact`,
      capability: c.capability,
      description: `Impacts include ${c.requiredImpacts.join(", ")} and exclude ${c.forbiddenImpacts.join(", ")}`,
      passed: c.requiredImpacts.every((k) => kinds.includes(k)) && !c.forbiddenImpacts.some((k) => kinds.includes(k)),
      required: true,
      evidence: `impacts: ${kinds.join(", ")}`,
    },
    {
      id: `${c.id}_compliance`,
      capability: c.capability,
      description: `Policy compliance is ${c.expectedCompliance}`,
      passed: cmp.policyCompliance === c.expectedCompliance,
      required: true,
      evidence: `compliance: ${cmp.policyCompliance}`,
    },
  ];
  if (c.mustCite)
    results.push({
      id: `${c.id}_cites_cause`,
      capability: c.capability,
      description: `Cites ${c.mustCite}`,
      passed: cmp.sourceReferences.some((r) => r.path === c.mustCite),
      required: true,
      evidence: cmp.sourceReferences.map((r) => `${r.revision}:${r.path}`).join(", "),
    });
  return results;
}

const text = (f: Finding) =>
  [f.title, f.behaviour, f.scenario.description, ...f.scenario.steps, ...f.interpretations.flatMap((i) => [i.label, i.description, i.financialImplication]), f.ownerQuestion]
    .join(" \n ")
    .toLowerCase();

export function scoreCreditStackInvestigation(inv: Investigation): CriterionResult[] {
  const F = inv.findings;
  const attemptsVsPages = (f: Finding) =>
    /attempt/.test(text(f)) && /(fail|retr)/.test(text(f)) && /(page|success)/.test(text(f)) && f.sourceReferences.some((r) => r.path === "src/billing/usage-metering.ts");
  const autoRetry = (f: Finding) => /(automatic|auto)[- ]?retr/.test(text(f));
  const first = (p: (f: Finding) => boolean) => {
    const i = F.findIndex(p);
    return i >= 0 ? `finding ${i + 1}: "${F[i].title}"` : "no matching finding";
  };
  return [
    {
      id: "cs_attempts_vs_successful_pages",
      capability: "billable_entity_identity",
      description: "Discovers that credits are consumed per processing attempt (incl. failures/retries) rather than per successfully processed page, citing the metering code",
      passed: F.some(attemptsVsPages),
      required: true,
      evidence: first(attemptsVsPages),
    },
    {
      id: "cs_automatic_retries",
      capability: "successful_completion",
      description: "Notices that platform-initiated automatic retries create additional consumption",
      passed: F.some(autoRetry),
      required: false,
      evidence: first(autoRetry),
    },
    {
      id: "cs_missing_instrumentation",
      capability: "missing_instrumentation",
      description: "Identifies evidence the application does not record for at least one decision",
      passed: F.some((f) => f.instrumentation.missingEvidence.length > 0 && f.instrumentation.readiness !== "observable"),
      required: false,
      evidence: first((f) => f.instrumentation.missingEvidence.length > 0 && f.instrumentation.readiness !== "observable"),
    },
  ];
}

export const QUICK_CASES = [
  { id: "quick_reportflow", repository: "reportflow", revision: "v1.0.0", promise: RF_PROMISE, score: scoreReportFlowInvestigation },
  { id: "quick_resolveai", repository: "resolveai", revision: "v1.2.0", promise: RA_PROMISE, score: scoreResolveAIInvestigation },
  { id: "quick_creditstack", repository: "creditstack", revision: "v1.1.0", promise: CS_PROMISE, score: scoreCreditStackInvestigation },
] as const;

export const CREDITSTACK_INVESTIGATION_CASE = {
  id: "inv_creditstack",
  repository: "creditstack",
  revision: "v1.1.0",
  promise: CS_PROMISE,
  score: scoreCreditStackInvestigation,
} as const;

export { commonChecks };
