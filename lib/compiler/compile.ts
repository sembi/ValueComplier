/**
 * Policy compilation: the runtime LLM proposes a structured policy from the user's decisions;
 * Zod + provenance validation reject unsupported or silently-resolved semantics; the user must
 * explicitly approve (server-signed) before the policy becomes executable.
 */
import crypto from "node:crypto";
import { z } from "zod";
import { createRepositoryConnector } from "../repository/connector";
import { validateCitations } from "../agent/citations";
import { getRuntimeProvider } from "../agent/llm";
import type { LLMProvider } from "../agent/llm/provider";
import { budgetsFromEnv, runAgentLoop, type LoopEvent, type LoopResult } from "../agent/loop";
import type { Finding } from "../agent/schemas";
import { UNSUPPORTED_EXAMPLES, assessVerifiability, vocabularyText } from "./capabilities";
import {
  CommercialPolicy,
  DecisionApplication,
  POLICY_SCHEMA_VERSION,
  PolicyRules,
  UnresolvedItem,
  policyContentHash,
  validatePolicyProvenance,
  type CommercialPolicy as Policy,
} from "./policy";
import { COMPILER_SYSTEM_PROMPT } from "./prompts";
import { sign, verify, type Signed } from "./signing";

export const PolicyProposal = z.object({
  billableEntity: z.string().min(1),
  rules: PolicyRules,
  decisionsApplied: z.array(DecisionApplication),
  unresolved: z.array(UnresolvedItem),
});
export type PolicyProposal = z.infer<typeof PolicyProposal>;

export interface InvestigationSource {
  runId: string;
  /** true when the findings come from a stored earlier investigation (never presented as fresh). */
  recorded: boolean;
  mode: string;
  repository: string;
  revision: string;
  findings: Finding[];
}

export interface CompileInput {
  promise: string;
  investigation: InvestigationSource;
  /** Plain-English answers from the commercial owner; "defer" defers a question. */
  decisions: string[];
  policyId?: string;
  version?: number;
}

export interface CompileRun {
  kind: "policy_compile";
  startedAt: string;
  result: LoopResult<PolicyProposal>;
  draft?: Policy;
  problems: string[];
}

function findingsText(findings: Finding[]): string {
  return findings
    .map(
      (f, i) =>
        `${i + 1}. [${f.category}] ${f.title}\n   Behaviour: ${f.behaviour}\n   Interpretations: ${f.interpretations.map((x) => x.label).join(" | ")}\n   Owner question: ${f.ownerQuestion}`,
    )
    .join("\n");
}

export async function compilePolicy(input: CompileInput, options: { provider?: LLMProvider; onEvent?: (e: LoopEvent) => void } = {}): Promise<CompileRun> {
  const startedAt = new Date().toISOString();
  const { repository, revision, findings } = input.investigation;
  const decisions = input.decisions.map((answer, i) => ({ index: i + 1, answer, status: answer.trim().toLowerCase() === "defer" ? ("deferred" as const) : ("approved" as const) }));
  const connector = createRepositoryConnector({ allowedRepositories: [repository] });

  const userMessage = `Pricing promise: "${input.promise}"
Repository: ${repository} @ ${revision}

Findings from the code investigation (${input.investigation.recorded ? "recorded earlier" : "fresh"} run ${input.investigation.runId}):
${findingsText(findings)}

Decisions from the commercial owner (verbatim):
${decisions.map((d) => `${d.index}. ${d.status === "deferred" ? "[DEFERRED]" : ""} ${d.answer}`).join("\n")}

Supported policy vocabulary for ${repository} (rules.kind = "${repository}"):
${vocabularyText(repository)}

Not supported (must be reported as unsupported_semantics, never approximated):
${UNSUPPORTED_EXAMPLES.map((x) => `- ${x}`).join("\n")}

Every dimension listed above must appear in rules as { "value": ..., "provenance": ... }.`;

  const result = await runAgentLoop<PolicyProposal>({
    provider: options.provider ?? getRuntimeProvider(),
    connector,
    repositoryTools: false,
    system: COMPILER_SYSTEM_PROMPT,
    userMessage,
    submitTool: { name: "submit_policy", description: "Submit the structured policy proposal.", schema: PolicyProposal },
    validate: (p) => {
      const problems: string[] = [];
      if (p.rules.kind !== repository) problems.push(`rules.kind must be "${repository}"`);
      problems.push(...validatePolicyProvenance({ rules: p.rules, decisions, decisionsApplied: p.decisionsApplied, unresolved: p.unresolved }));
      for (const a of p.decisionsApplied)
        for (const f of a.resolvesFindings) if (f > findings.length) problems.push(`decision ${a.decision} refers to finding ${f}, which does not exist`);
      return problems;
    },
    budgets: { ...budgetsFromEnv(), maxTurns: 6, maxToolCalls: 0 },
    onEvent: options.onEvent,
  });

  const problems = [...result.residualProblems];
  let draft: Policy | undefined;
  if (result.submission && result.status === "completed" && problems.length === 0) {
    const p = result.submission;
    const used = [...new Set(p.decisionsApplied.filter((a) => a.supported).flatMap((a) => a.resolvesFindings))].sort((a, b) => a - b);
    const evidence = used.map((n) => ({ finding: n, title: findings[n - 1].title, sourceReferences: findings[n - 1].sourceReferences }));
    const refChecks = validateCitations(connector, evidence.flatMap((e) => e.sourceReferences), { repository, revisions: [revision] });
    if (refChecks.some((c) => !c.valid)) problems.push(`evidence citations invalid: ${refChecks.filter((c) => !c.valid).map((c) => c.problem).join("; ")}`);
    const candidate = {
      schemaVersion: POLICY_SCHEMA_VERSION,
      policyId: input.policyId ?? `pol_${crypto.randomBytes(5).toString("hex")}`,
      version: input.version ?? 1,
      status: "draft" as const,
      promise: input.promise,
      repository,
      revision,
      investigation: { runId: input.investigation.runId, recorded: input.investigation.recorded, mode: input.investigation.mode },
      decisions,
      decisionsApplied: p.decisionsApplied,
      billableEntity: p.billableEntity,
      rules: p.rules,
      evidence,
      unresolved: p.unresolved,
      verifiability: assessVerifiability(p.rules, repository, revision),
      createdAt: new Date().toISOString(),
    };
    const parsed = CommercialPolicy.safeParse(candidate);
    if (parsed.success) draft = parsed.data;
    else problems.push(...parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
  }
  return { kind: "policy_compile", startedAt, result, draft, problems };
}

/** Explicit user approval: re-validates, versions, hashes and signs. Only approved policies execute. */
export function approvePolicy(draft: Policy): Signed<Policy> {
  const p = CommercialPolicy.parse(draft);
  const problems = validatePolicyProvenance(p);
  if (problems.length) throw new Error(`policy cannot be approved: ${problems.join("; ")}`);
  const approved: Policy = { ...p, status: "approved", approvedAt: new Date().toISOString() };
  approved.hash = policyContentHash(approved);
  return sign("policy", approved);
}

export function verifyApprovedPolicy(signed: Signed<Policy>): Policy {
  const p = CommercialPolicy.parse(verify("policy", signed));
  if (p.status !== "approved" || p.hash !== policyContentHash(p)) throw new Error("policy is not an approved, unmodified policy");
  return p;
}

/** Plain-English rendering of a policy for review. */
export function describePolicy(p: Policy): string[] {
  const out = [`Policy ${p.policyId} v${p.version} (${p.status}) — ${p.repository}@${p.revision}`, `Promise: "${p.promise}"`, `Billable entity: ${p.billableEntity}`, "Rules:"];
  for (const [k, d] of Object.entries(p.rules).filter(([k]) => k !== "kind")) {
    const dim = d as { value: unknown; provenance: string };
    out.push(`  ${k} = ${JSON.stringify(dim.value)}  [${dim.provenance}]`);
  }
  if (p.unresolved.length) out.push("Unresolved:", ...p.unresolved.map((u) => `  - (${u.reason}) ${u.question} — ${u.detail}`));
  out.push(`Verifiability: ${p.verifiability.status}${p.verifiability.missingInstrumentation.length ? ` (${p.verifiability.missingInstrumentation.join("; ")})` : ""}`);
  return out;
}
