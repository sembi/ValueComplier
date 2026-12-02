import { z } from "zod";
import { RISK_TAXONOMY } from "./prompts";

export const RiskCategory = z.enum(RISK_TAXONOMY.map((c) => c.id) as [string, ...string[]]);

export const SourceReference = z.object({
  repository: z.string(),
  revision: z.string(),
  path: z.string().describe("File path relative to the repository root"),
  startLine: z.number().int().min(1),
  endLine: z.number().int().min(1),
  excerpt: z.string().min(1).describe("Verbatim source text from these lines (without line-number prefixes)"),
});
export type SourceReference = z.infer<typeof SourceReference>;

const EvidenceType = z.enum(["direct_code", "inference"]);

export const Interpretation = z.object({
  label: z.string().min(1).max(120),
  description: z.string().min(1),
  financialImplication: z.string().min(1).describe("What customers would be charged under this interpretation, ideally for the scenario"),
});

export const Finding = z.object({
  title: z.string().min(1).max(160),
  category: RiskCategory,
  behaviour: z.string().min(1).describe("What the application actually does"),
  sourceReferences: z.array(SourceReference).min(1),
  evidenceType: EvidenceType,
  scenario: z.object({ description: z.string().min(1), steps: z.array(z.string().min(1)).min(1) }),
  interpretations: z.array(Interpretation).min(2),
  ownerQuestion: z.string().min(1),
  instrumentation: z.object({
    readiness: z.enum(["observable", "partially_observable", "not_observable"]),
    observableSignals: z.array(z.string()),
    missingEvidence: z.array(z.string()),
  }),
});
export type Finding = z.infer<typeof Finding>;

export const CategoryAssessment = z.object({
  category: RiskCategory,
  assessment: z.enum(["finding", "no_issue_found", "not_applicable", "insufficient_evidence"]),
  note: z.string(),
});

export const Investigation = z
  .object({
    summary: z.string().min(1),
    noAmbiguityFound: z.boolean(),
    noAmbiguityRationale: z.string().optional(),
    findings: z.array(Finding).max(10),
    categoryAssessments: z.array(CategoryAssessment),
  })
  .refine((v) => v.noAmbiguityFound === (v.findings.length === 0), {
    message: "noAmbiguityFound must be true exactly when findings is empty",
  })
  .refine((v) => !v.noAmbiguityFound || !!v.noAmbiguityRationale, { message: "noAmbiguityRationale is required when no ambiguity is found" });
export type Investigation = z.infer<typeof Investigation>;

export const ComparisonVerdict = z.enum([
  "violates_approved_policy",
  "increases_charges_consistent_with_policy",
  "no_commercial_impact",
  "undetermined",
]);

export const RevisionComparison = z.object({
  changeSummary: z.string().min(1),
  verdict: ComparisonVerdict,
  rationale: z.string().min(1),
  affectedBehaviours: z.array(
    z.object({ customerActivity: z.string().min(1), baseCharge: z.string().min(1), headCharge: z.string().min(1), allowedByPolicy: z.enum(["yes", "no", "unclear"]) }),
  ),
  sourceReferences: z.array(SourceReference).min(1),
  evidenceType: EvidenceType,
  missingEvidence: z.array(z.string()),
});
export type RevisionComparison = z.infer<typeof RevisionComparison>;

export const ScenarioProposal = z.object({
  title: z.string().min(1),
  rationale: z.string().min(1),
  actions: z.array(z.record(z.string(), z.unknown())).min(1).max(40),
  proposedAssertions: z
    .array(z.object({ interpretation: z.string().min(1), expectedUsageUnits: z.number().int().min(0), reasoning: z.string().min(1) }))
    .min(1),
});
export type ScenarioProposal = z.infer<typeof ScenarioProposal>;

/** JSON schema for an LLM tool, generated from a Zod schema (refinements are enforced on our side). */
export function toolParameters(schema: z.ZodType): Record<string, unknown> {
  const s = z.toJSONSchema(schema, { unrepresentable: "any" }) as Record<string, unknown>;
  delete s.$schema;
  return s;
}

// ---------- Revision comparison V2: commercial impact and policy compliance as separate axes ----------
export const CommercialImpactKind = z.enum([
  "no_behavioural_impact",
  "increased_billable_usage",
  "reduced_billable_usage",
  "new_billable_capability",
  "undetermined",
]);
export const PolicyCompliance = z.enum(["compliant", "non_compliant", "commercial_decision_required", "insufficient_evidence"]);

export const RevisionComparisonV2 = z
  .object({
    changeSummary: z.string().min(1),
    commercialImpacts: z
      .array(z.object({ kind: CommercialImpactKind, description: z.string().min(1) }))
      .min(1)
      .describe("Every distinct commercial effect of the change; use no_behavioural_impact alone when nothing billable changes"),
    policyCompliance: PolicyCompliance,
    complianceRationale: z.string().min(1),
    affectedBehaviours: z.array(
      z.object({ customerActivity: z.string().min(1), baseCharge: z.string().min(1), headCharge: z.string().min(1), allowedByPolicy: z.enum(["yes", "no", "unclear"]) }),
    ),
    sourceReferences: z.array(SourceReference).min(1),
    evidenceType: EvidenceType,
    missingEvidence: z.array(z.string()),
  })
  .refine((v) => !v.commercialImpacts.some((i) => i.kind === "no_behavioural_impact") || v.commercialImpacts.length === 1, {
    message: "no_behavioural_impact cannot be combined with other impacts",
  });
export type RevisionComparisonV2 = z.infer<typeof RevisionComparisonV2>;
