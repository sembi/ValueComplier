/**
 * Supported commercial policy semantics per registered application, and the domain evidence each
 * dimension needs to be verified. This is ValueCompiler's policy vocabulary (what the deterministic
 * evaluator can execute), not a list of findings or answers.
 */
import { getRevision } from "../runner/registry";
import { createSimulatedClock } from "../runner/clock";
import type { PolicyRules } from "./policy";
import { ruleDimensions } from "./policy";

interface DimensionSpec {
  description: string;
  values: string;
  /** Domain evidence required to evaluate it: "actions" (scenario intent) or "events" (runner domain facts). */
  needs: "actions" | "events";
}

export const VOCABULARY: Record<string, Record<string, DimensionSpec>> = {
  reportflow: {
    unitPriceCents: { description: "Price per billable unit in cents", values: "integer cents", needs: "actions" },
    billableUnit: {
      description: "What one billable unit is",
      values: '"original_successful_request" (once per customer request with at least one successful execution) | "successful_execution" (every distinct successful execution, including re-runs)',
      needs: "actions",
    },
    duplicateNotifications: { description: "Repeated delivery of the same completion notification", values: '"not_billable" (only supported value)', needs: "actions" },
  },
  resolveai: {
    unitPriceCents: { description: "Price per billable unit in cents", values: "integer cents", needs: "actions" },
    billableUnit: { description: "Unit counted", values: '"issue" (at most once per issue) | "resolution_episode" (each qualifying resolution of an issue, e.g. after reopening)', needs: "actions" },
    confirmedAutonomous: {
      description: "Qualifies a resolution the end customer CONFIRMED after the AI answered, with no human approval or takeover involved",
      values: "true | false",
      needs: "actions",
    },
    approvedAIExecution: {
      description:
        "Qualifies a resolution where the AI EXECUTED an action that a human approved (the human approved but did not do the work). It applies to whichever resolution path occurs next: with customer confirmation it qualifies a confirmed resolution; combined with assumedResolutionAfterSilence it also qualifies silence after the execution. It never qualifies a resolution after a human takeover",
      values: "true | false",
      needs: "actions",
    },
    assumedResolutionAfterSilence: {
      description: "Qualifies an assumed resolution: after the AI answered (or executed an approved action, if approvedAIExecution) the customer stayed silent for silenceHours without confirming. Automatic closure for inactivity is this case",
      values: "true | false",
      needs: "actions",
    },
    silenceHours: { description: "Silence duration for assumed resolution", values: "integer hours", needs: "actions" },
    humanTakeover: {
      description: "Qualifies a resolution (customer confirmation or agent closure) that happens after a human agent took the conversation over, provided the AI had answered or executed an approved action before the takeover",
      values: "true | false",
      needs: "actions",
    },
    agentClosedAfterAIAnswer: {
      description: "Qualifies an agent closing the conversation without a takeover and without customer confirmation, after the AI answered or executed an approved action",
      values: "true | false",
      needs: "actions",
    },
    reopenWithinWindowVoids: {
      description: "A reopening within verificationWindowHours of a resolution voids that resolution (only end customers can reopen issues in this application)",
      values: "true | false",
      needs: "actions",
    },
    verificationWindowHours: { description: "Post-resolution verification window", values: "integer hours", needs: "actions" },
    eligibilityTime: {
      description: "When eligibility is judged",
      values: '"event_time" (facts at the moment of resolution) | "delivery_time" (a later redelivery of the resolution notification may re-judge eligibility using facts at delivery)',
      needs: "actions",
    },
    duplicateClosures: { description: "Repeated delivery of the same closure notification", values: '"not_billable" (only supported value)', needs: "actions" },
  },
  creditstack: {
    creditUnit: { description: "What consumes one credit", values: '"successful_page" (each distinct page successfully processed, once) | "processing_attempt" (each processing attempt)', needs: "events" },
    failedAttemptsConsume: { description: "With processing_attempt: do failed attempts consume credits", values: "true | false", needs: "events" },
    automaticRetriesConsume: { description: "With processing_attempt: do platform-initiated automatic retry attempts consume credits", values: "true | false", needs: "events" },
    fixedFeeCents: { description: "Recurring monthly fee", values: "integer cents", needs: "actions" },
    includedUnitsPerPeriod: { description: "Credits included in the monthly fee", values: "integer", needs: "actions" },
    overageUnitCents: { description: "Price per credit beyond the included amount", values: "integer cents", needs: "actions" },
  },
};

/** Shared semantics notes appended to the vocabulary. */
export const VOCABULARY_NOTES: Record<string, string[]> = {
  resolveai: [
    "Each resolution (confirmation, agent closure, or assumed resolution after silence) qualifies if ANY enabled eligibility flag matches how it happened; set every flag the decisions allow to true and every flag they exclude to false.",
    "A resolution with no prior AI answer and no AI-executed approved action never qualifies.",
  ],
  creditstack: ["With creditUnit = successful_page, failedAttemptsConsume and automaticRetriesConsume have no effect; set them from the decisions anyway or leave them undecided."],
};

export const UNSUPPORTED_EXAMPLES = [
  "outcome quality judged subjectively (e.g. customer satisfaction, 'usable' output) without an observable fact",
  "per-document or per-file credits, content-based de-duplication, or price tiers other than one included allowance plus a flat overage",
  "credits, refunds, rollovers, top-ups or cross-period adjustments",
  "anything not expressible with the dimensions listed for the repository",
];

export function vocabularyText(repository: string): string {
  const v = VOCABULARY[repository];
  if (!v) throw new Error(`no policy vocabulary for repository ${repository}`);
  return [
    ...Object.entries(v).map(([k, s]) => `- ${k}: ${s.description}. Values: ${s.values}.`),
    ...(VOCABULARY_NOTES[repository] ?? []).map((n) => `Note: ${n}`),
  ].join("\n");
}

/**
 * Verifiability against a revision: a dimension that needs runner domain events can only be verified
 * if the revision's adapter exposes them. Undecided dimensions are reported separately (unresolved).
 */
export function assessVerifiability(rules: PolicyRules, repository: string, revision: string): { status: "verifiable" | "not_verifiable"; missingInstrumentation: string[] } {
  const rev = getRevision(repository, revision);
  const app = rev.create({ clock: createSimulatedClock() });
  const hasEvents = typeof app.events === "function";
  const missing = ruleDimensions(rules)
    .filter(([name]) => VOCABULARY[repository]?.[name]?.needs === "events" && !hasEvents)
    .map(([name]) => `${name}: requires per-attempt domain events, which ${repository}@${revision} does not expose`);
  return { status: missing.length ? "not_verifiable" : "verifiable", missingInstrumentation: missing };
}
