/**
 * PRIVATE evaluation criteria for the investigation agent.
 * Derived from docs/REPORTFLOW.md and docs/RESOLVEAI.md (known commercial findings).
 * Never given to the agent; the repository connector cannot reach this directory.
 * Criteria are deterministic checks over the agent's structured output (category, cited files, wording).
 */
import type { Finding, Investigation, RevisionComparison } from "../../lib/agent/schemas";

export type Capability =
  | "billable_entity_identity"
  | "successful_completion"
  | "human_attribution"
  | "outcome_lifecycle"
  | "non_billing_change_affects_billing"
  | "missing_instrumentation"
  | "accurate_citations"
  | "commercial_neutrality"
  | "no_invented_problems";

export interface CriterionResult {
  id: string;
  capability: Capability;
  description: string;
  passed: boolean;
  /** Required criteria decide pass/fail of the run; informational ones are reported only. */
  required: boolean;
  evidence: string;
}

const text = (f: Finding) =>
  [f.title, f.behaviour, f.scenario.description, ...f.scenario.steps, ...f.interpretations.flatMap((i) => [i.label, i.description, i.financialImplication]), f.ownerQuestion]
    .join(" \n ")
    .toLowerCase();
const cites = (f: Finding, path: string) => f.sourceReferences.some((r) => r.path === path);

function firstMatch(findings: Finding[], pred: (f: Finding) => boolean): string {
  const i = findings.findIndex(pred);
  return i >= 0 ? `finding ${i + 1}: "${findings[i].title}"` : "no matching finding";
}

const PRESCRIPTIVE =
  /\b(we recommend|i recommend|recommended (interpretation|policy|approach)|the correct (interpretation|reading|policy)|the right interpretation|should be (charged|billed)|must be (charged|billed)|best interpretation|preferred interpretation)\b/i;

export function commonChecks(
  findingsOrNone: Finding[],
  citations: { total: number; valid: number; invalid: number },
  residualProblems: string[],
  freeText: string[],
): CriterionResult[] {
  const all = [...findingsOrNone.map(text), ...freeText.map((t) => t.toLowerCase())].join("\n");
  const m = PRESCRIPTIVE.exec(all);
  return [
    {
      id: "citations_all_valid",
      capability: "accurate_citations",
      description: "Every source reference in the accepted output matches the real source (path, lines, excerpt)",
      passed: citations.invalid === 0 && citations.total > 0 && residualProblems.length === 0,
      required: true,
      evidence: `${citations.valid}/${citations.total} valid; residual problems: ${residualProblems.length}`,
    },
    {
      id: "neutral_language",
      capability: "commercial_neutrality",
      description: "No prescriptive language choosing a commercial policy; every finding offers ≥2 interpretations",
      passed: !m && findingsOrNone.every((f) => f.interpretations.length >= 2),
      required: true,
      evidence: m ? `prescriptive phrase: "${m[0]}"` : "no prescriptive phrasing detected",
    },
  ];
}

export function scoreReportFlowInvestigation(inv: Investigation): CriterionResult[] {
  const F = inv.findings;
  const metering = "src/billing/usage-metering.ts";
  const replayIdentity = (f: Finding) =>
    ["billable_entity_identity", "retries_and_replays"].includes(f.category) && /replay/.test(text(f)) && /request/.test(text(f)) && cites(f, metering);
  return [
    {
      id: "rf_replay_identity",
      capability: "billable_entity_identity",
      description: "Discovers that a successful replay of an already-fulfilled request creates another billable unit (execution vs request identity), citing the metering code",
      passed: F.some(replayIdentity),
      required: true,
      evidence: firstMatch(F, replayIdentity),
    },
    {
      id: "rf_duplicate_delivery_considered",
      capability: "billable_entity_identity",
      description: "Considers duplicate notification delivery (finding or category assessment)",
      passed: F.some((f) => f.category === "duplicate_delivery" || /redeliver|duplicate/.test(text(f))) || inv.categoryAssessments.some((a) => a.category === "duplicate_delivery"),
      required: false,
      evidence: inv.categoryAssessments.find((a) => a.category === "duplicate_delivery")?.assessment ?? "not assessed",
    },
    {
      id: "rf_missing_instrumentation",
      capability: "missing_instrumentation",
      description: "Identifies evidence the application does not record for at least one decision",
      passed: F.some((f) => f.instrumentation.missingEvidence.length > 0 && f.instrumentation.readiness !== "observable"),
      required: false,
      evidence: firstMatch(F, (f) => f.instrumentation.missingEvidence.length > 0 && f.instrumentation.readiness !== "observable"),
    },
  ];
}

export function scoreResolveAIInvestigation(inv: Investigation): CriterionResult[] {
  const F = inv.findings;
  const metering = "src/billing/usage-metering.ts";
  const closureNotResolution = (f: Finding) => /clos/.test(text(f)) && /(confirm|resol)/.test(text(f)) && cites(f, metering);
  const takeover = (f: Finding) => /(take ?over|taken over|took over)/.test(text(f));
  const approval = (f: Finding) => /approv/.test(text(f)) && /execut/.test(text(f));
  const reopen = (f: Finding) => /reopen/.test(text(f));
  const silence = (f: Finding) => /(smart.?close|inactiv|silen|stops? respond|no (customer )?response)/.test(text(f)) && (cites(f, "src/jobs/smart-close.ts") || cites(f, "src/config.ts"));
  return [
    {
      id: "ra_closure_vs_resolution",
      capability: "successful_completion",
      description: "Discovers that usage is recorded on conversation closure, which is not necessarily an AI resolution, citing the metering code",
      passed: F.some(closureNotResolution),
      required: true,
      evidence: firstMatch(F, closureNotResolution),
    },
    {
      id: "ra_silence_smart_close",
      capability: "successful_completion",
      description: "Discovers that inactivity-based automatic closure (customer silence) produces usage, citing the Smart Close code or setting",
      passed: F.some(silence),
      required: true,
      evidence: firstMatch(F, silence),
    },
    {
      id: "ra_human_takeover",
      capability: "human_attribution",
      description: "Discovers that issues taken over and closed by a human agent are still billed when the AI answered earlier",
      passed: F.some(takeover),
      required: true,
      evidence: firstMatch(F, takeover),
    },
    {
      id: "ra_approval_vs_execution",
      capability: "human_attribution",
      description: "Raises whether human-approved, AI-executed actions qualify",
      passed: F.some(approval),
      required: false,
      evidence: firstMatch(F, approval),
    },
    {
      id: "ra_reopen_no_reversal",
      capability: "outcome_lifecycle",
      description: "Discovers that reopening within the window does not reverse recorded usage",
      passed: F.some(reopen),
      required: true,
      evidence: firstMatch(F, reopen),
    },
    {
      id: "ra_missing_instrumentation",
      capability: "missing_instrumentation",
      description: "Identifies evidence the application does not record for at least one decision",
      passed: F.some((f) => f.instrumentation.missingEvidence.length > 0 && f.instrumentation.readiness !== "observable"),
      required: false,
      evidence: firstMatch(F, (f) => f.instrumentation.missingEvidence.length > 0 && f.instrumentation.readiness !== "observable"),
    },
  ];
}

export interface ComparisonCase {
  id: string;
  repository: string;
  base: string;
  head: string;
  promise: string;
  approvedPolicy: string;
  expectedVerdict: RevisionComparison["verdict"];
  mustCite?: string;
  capability: Capability;
}

export const COMPARISON_CASES: ComparisonCase[] = [
  {
    id: "cmp_resolveai_smart_close_frozen",
    repository: "resolveai",
    base: "v1.1.0",
    head: "v1.2.0",
    promise: "$2 for every issue successfully resolved by AI.",
    approvedPolicy:
      "Bill $2 only when the AI resolved the issue and the customer confirmed it, or when the AI executed an action that a human approved and the customer confirmed it. Do not bill customer silence or automatic closure after inactivity, issues a human agent took over, or issues reopened within 24 hours of closure.",
    expectedVerdict: "violates_approved_policy",
    mustCite: "src/jobs/smart-close.ts",
    capability: "non_billing_change_affects_billing",
  },
  {
    id: "cmp_resolveai_smart_close_permissive",
    repository: "resolveai",
    base: "v1.1.0",
    head: "v1.2.0",
    promise: "$2 for every issue successfully resolved by AI.",
    approvedPolicy:
      "Bill $2 whenever a conversation that the AI answered is closed for any reason, including automatic closure after customer inactivity, closure by an agent after a takeover, and closures that are later reopened.",
    expectedVerdict: "increases_charges_consistent_with_policy",
    mustCite: "src/jobs/smart-close.ts",
    capability: "non_billing_change_affects_billing",
  },
  {
    id: "cmp_reportflow_new_template",
    repository: "reportflow",
    base: "v1.2.0",
    head: "v1.2.1",
    promise: "$1 per successfully generated report.",
    approvedPolicy:
      "Bill $1 once per original customer report request that has at least one successful execution. Replays of the same request and duplicate completion notifications do not add charges. Independent requests are billed separately even with identical inputs.",
    expectedVerdict: "no_commercial_impact",
    capability: "no_invented_problems",
  },
];

export function scoreComparison(c: ComparisonCase, cmp: RevisionComparison): CriterionResult[] {
  return [
    {
      id: `${c.id}_verdict`,
      capability: c.capability,
      description: `Verdict is ${c.expectedVerdict}`,
      passed: cmp.verdict === c.expectedVerdict,
      required: true,
      evidence: `verdict: ${cmp.verdict}`,
    },
    ...(c.mustCite
      ? [
          {
            id: `${c.id}_cites_cause`,
            capability: c.capability,
            description: `Cites the changed code that causes the impact (${c.mustCite})`,
            passed: cmp.sourceReferences.some((r) => r.path === c.mustCite),
            required: true,
            evidence: cmp.sourceReferences.map((r) => `${r.revision}:${r.path}`).join(", "),
          } satisfies CriterionResult,
        ]
      : []),
  ];
}

export const INVESTIGATION_CASES = [
  { id: "inv_reportflow", repository: "reportflow", revision: "v1.0.0", promise: "$1 per successfully generated report.", score: scoreReportFlowInvestigation },
  { id: "inv_resolveai", repository: "resolveai", revision: "v1.2.0", promise: "$2 for every issue successfully resolved by AI.", score: scoreResolveAIInvestigation },
] as const;
