/**
 * Structured, versioned commercial policy.
 *
 * Only semantics the deterministic evaluator can execute are representable. Every rule dimension
 * carries its provenance: "promise" (only allowed for prices/plan amounts stated in the promise),
 * "decision:<n>" (an approved user decision), or "unresolved" (value "undecided").
 */
import crypto from "node:crypto";
import { z } from "zod";
import { SourceReference } from "../agent/schemas";

export const POLICY_SCHEMA_VERSION = 1;

const Provenance = z.string().regex(/^(promise|decision:\d+|unresolved)$/, 'provenance must be "promise", "decision:<n>" or "unresolved"');

function dim<T extends z.ZodType>(value: T) {
  return z.object({ value: z.union([value, z.literal("undecided")]), provenance: Provenance });
}
const Cents = z.number().int().min(0).max(1_000_000);
const Bool = z.boolean();

export const ReportFlowRules = z.object({
  kind: z.literal("reportflow"),
  unitPriceCents: dim(Cents),
  billableUnit: dim(z.enum(["original_successful_request", "successful_execution"])),
  duplicateNotifications: dim(z.literal("not_billable")),
});

export const ResolveAIRules = z.object({
  kind: z.literal("resolveai"),
  unitPriceCents: dim(Cents),
  billableUnit: dim(z.enum(["issue", "resolution_episode"])),
  confirmedAutonomous: dim(Bool),
  approvedAIExecution: dim(Bool),
  assumedResolutionAfterSilence: dim(Bool),
  silenceHours: dim(z.number().int().min(1).max(720)),
  humanTakeover: dim(Bool),
  agentClosedAfterAIAnswer: dim(Bool),
  reopenWithinWindowVoids: dim(Bool),
  verificationWindowHours: dim(z.number().int().min(1).max(720)),
  eligibilityTime: dim(z.enum(["event_time", "delivery_time"])),
  duplicateClosures: dim(z.literal("not_billable")),
});

export const CreditStackRules = z.object({
  kind: z.literal("creditstack"),
  creditUnit: dim(z.enum(["successful_page", "processing_attempt"])),
  failedAttemptsConsume: dim(Bool),
  automaticRetriesConsume: dim(Bool),
  fixedFeeCents: dim(Cents),
  includedUnitsPerPeriod: dim(z.number().int().min(0).max(1_000_000)),
  overageUnitCents: dim(Cents),
});

export const PolicyRules = z.discriminatedUnion("kind", [ReportFlowRules, ResolveAIRules, CreditStackRules]);
export type PolicyRules = z.infer<typeof PolicyRules>;
export type RuleDimension = { value: unknown; provenance: string };

/** Dimensions whose value may legitimately come from the promise text (prices and plan amounts). */
export const PROMISE_DIMENSIONS = new Set(["unitPriceCents", "fixedFeeCents", "includedUnitsPerPeriod", "overageUnitCents"]);

export const UserDecision = z.object({
  index: z.number().int().min(1),
  /** Verbatim answer from the commercial owner, or "defer". */
  answer: z.string().min(1).max(1000),
  status: z.enum(["approved", "deferred"]),
});

export const DecisionApplication = z.object({
  decision: z.number().int().min(1),
  dimensions: z.array(z.string()),
  supported: z.boolean(),
  resolvesFindings: z.array(z.number().int().min(1)),
  note: z.string(),
});

export const UnresolvedItem = z.object({
  question: z.string().min(1),
  reason: z.enum(["deferred", "unsupported_semantics", "not_verifiable", "not_addressed"]),
  detail: z.string(),
  decision: z.number().int().min(1).optional(),
});

export const CommercialPolicy = z.object({
  schemaVersion: z.literal(POLICY_SCHEMA_VERSION),
  policyId: z.string(),
  version: z.number().int().min(1),
  status: z.enum(["draft", "approved"]),
  promise: z.string().min(1),
  repository: z.string(),
  revision: z.string(),
  investigation: z.object({ runId: z.string(), recorded: z.boolean(), mode: z.string() }),
  decisions: z.array(UserDecision),
  decisionsApplied: z.array(DecisionApplication),
  billableEntity: z.string().min(1),
  rules: PolicyRules,
  evidence: z.array(z.object({ finding: z.number().int().min(1), title: z.string(), sourceReferences: z.array(SourceReference) })),
  unresolved: z.array(UnresolvedItem),
  verifiability: z.object({ status: z.enum(["verifiable", "not_verifiable"]), missingInstrumentation: z.array(z.string()) }),
  createdAt: z.string(),
  approvedAt: z.string().optional(),
  hash: z.string().optional(),
});
export type CommercialPolicy = z.infer<typeof CommercialPolicy>;

/** Rule dimensions as [name, dimension] pairs (excluding the discriminator). */
export function ruleDimensions(rules: PolicyRules): Array<[string, RuleDimension]> {
  return Object.entries(rules).filter(([k]) => k !== "kind") as Array<[string, RuleDimension]>;
}

/** Structural checks independent of the LLM: provenance, decision coverage, unsupported handling. */
export function validatePolicyProvenance(p: Pick<CommercialPolicy, "rules" | "decisions" | "decisionsApplied" | "unresolved">): string[] {
  const problems: string[] = [];
  const applied = new Map(p.decisionsApplied.map((a) => [a.decision, a]));
  for (const d of p.decisions) {
    const a = applied.get(d.index);
    if (!a) problems.push(`decision ${d.index} is not accounted for in decisionsApplied`);
    else if (d.status === "deferred" && a.dimensions.length > 0) problems.push(`decision ${d.index} was deferred and must not set any dimension`);
    if (a && !a.supported) {
      if (a.dimensions.length > 0) problems.push(`decision ${d.index} is unsupported and must not set any dimension`);
      if (!p.unresolved.some((u) => u.decision === d.index && u.reason === "unsupported_semantics"))
        problems.push(`decision ${d.index} is unsupported and needs an unresolved entry with reason unsupported_semantics`);
    }
    if (d.status === "deferred" && !p.unresolved.some((u) => u.decision === d.index && u.reason === "deferred"))
      problems.push(`decision ${d.index} was deferred and needs an unresolved entry with reason deferred`);
  }
  for (const a of p.decisionsApplied) if (!p.decisions.some((d) => d.index === a.decision)) problems.push(`decisionsApplied refers to unknown decision ${a.decision}`);

  for (const [name, d] of ruleDimensions(p.rules)) {
    if (d.value === "undecided") {
      if (d.provenance !== "unresolved") problems.push(`${name}: undecided dimensions must have provenance "unresolved"`);
      continue;
    }
    if (d.provenance === "unresolved") problems.push(`${name}: a concrete value needs provenance "promise" or "decision:<n>"`);
    else if (d.provenance === "promise") {
      if (!PROMISE_DIMENSIONS.has(name)) problems.push(`${name}: only prices and plan amounts may come from the promise; this dimension needs an approved decision or must stay undecided`);
    } else {
      const n = Number(d.provenance.split(":")[1]);
      const decision = p.decisions.find((x) => x.index === n);
      const a = applied.get(n);
      if (!decision || decision.status !== "approved") problems.push(`${name}: provenance ${d.provenance} is not an approved decision`);
      else if (!a || !a.supported || !a.dimensions.includes(name)) problems.push(`${name}: decisionsApplied for decision ${n} must list this dimension as supported`);
    }
  }
  return problems;
}

/** Stable JSON with sorted keys (for hashing and signing). */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.keys(v as Record<string, unknown>)
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  return JSON.stringify(v);
}

export function policyContentHash(p: CommercialPolicy): string {
  const { status: _s, approvedAt: _a, hash: _h, ...content } = p;
  return crypto.createHash("sha256").update(canonicalJson(content)).digest("hex");
}
