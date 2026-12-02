/**
 * Generic investigation agent: one prompt, one tool set, any registered repository.
 * Inputs are limited to the pricing promise, a short product description, the repository and
 * the revision. No benchmarks, known findings or product-specific instructions are provided.
 */
import crypto from "node:crypto";
import { createRepositoryConnector, repositoryToolDefinitions } from "../repository/connector";
import { validateCitations, type CitationCheck } from "./citations";
import { getRuntimeProvider } from "./llm";
import type { LLMProvider } from "./llm/provider";
import { budgetsFromEnv, runAgentLoop, type AgentBudgets, type LoopEvent, type LoopResult } from "./loop";
import { COMPARISON_SYSTEM_PROMPT, INVESTIGATION_SYSTEM_PROMPT, comparisonUserMessage, investigationUserMessage } from "./prompts";
import { Investigation, RevisionComparison, type SourceReference } from "./schemas";

const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 16);
export const PROMPT_FINGERPRINT = {
  investigation: sha(INVESTIGATION_SYSTEM_PROMPT),
  comparison: sha(COMPARISON_SYSTEM_PROMPT),
  tools: sha(JSON.stringify(repositoryToolDefinitions())),
};

export interface RunOptions {
  provider?: LLMProvider;
  budgets?: AgentBudgets;
  onEvent?: (e: LoopEvent) => void;
}

export interface CitationSummary {
  total: number;
  valid: number;
  invalid: number;
  checks: CitationCheck[];
}

function citationProblems(checks: CitationCheck[], label: (i: number) => string): string[] {
  return checks.flatMap((c, i) => (c.valid ? [] : [`${label(i)} (${c.reference.path}:${c.reference.startLine}-${c.reference.endLine}): ${c.problem}`]));
}

function summarizeCitations(checks: CitationCheck[]): CitationSummary {
  const valid = checks.filter((c) => c.valid).length;
  return { total: checks.length, valid, invalid: checks.length - valid, checks };
}

export interface InvestigationInput {
  promise: string;
  productDescription: string;
  repository: string;
  revision: string;
}

export interface InvestigationRun {
  kind: "investigation";
  runId: string;
  startedAt: string;
  input: InvestigationInput;
  prompt: typeof PROMPT_FINGERPRINT;
  result: LoopResult<Investigation>;
  citations: CitationSummary;
}

export async function investigate(input: InvestigationInput, options: RunOptions = {}): Promise<InvestigationRun> {
  const startedAt = new Date().toISOString();
  const provider = options.provider ?? getRuntimeProvider();
  const connector = createRepositoryConnector({ allowedRepositories: [input.repository] });
  const scope = { repository: input.repository, revisions: [input.revision] };
  const refsOf = (inv: Investigation) =>
    inv.findings.flatMap((f, fi) => f.sourceReferences.map((r, ri) => ({ r, label: `findings[${fi}].sourceReferences[${ri}]` })));

  const result = await runAgentLoop<Investigation>({
    provider,
    connector,
    system: INVESTIGATION_SYSTEM_PROMPT,
    userMessage: investigationUserMessage(input),
    submitTool: {
      name: "submit_investigation",
      description: "Submit the final structured investigation. Call exactly once when done.",
      schema: Investigation,
    },
    validate: (inv) => {
      const refs = refsOf(inv);
      const checks = validateCitations(connector, refs.map((x) => x.r), scope);
      return citationProblems(checks, (i) => refs[i].label);
    },
    budgets: options.budgets ?? budgetsFromEnv(),
    onEvent: options.onEvent,
  });

  const refs = result.submission ? refsOf(result.submission).map((x) => x.r) : [];
  return {
    kind: "investigation",
    runId: `inv_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`,
    startedAt,
    input,
    prompt: PROMPT_FINGERPRINT,
    result,
    citations: summarizeCitations(validateCitations(connector, refs, scope)),
  };
}

export interface ComparisonInput {
  promise: string;
  approvedPolicy: string;
  productDescription: string;
  repository: string;
  base: string;
  head: string;
}

export interface ComparisonRun {
  kind: "comparison";
  runId: string;
  startedAt: string;
  input: ComparisonInput;
  prompt: typeof PROMPT_FINGERPRINT;
  result: LoopResult<RevisionComparison>;
  citations: CitationSummary;
}

export async function compareRevisions(input: ComparisonInput, options: RunOptions = {}): Promise<ComparisonRun> {
  const startedAt = new Date().toISOString();
  const provider = options.provider ?? getRuntimeProvider();
  const connector = createRepositoryConnector({ allowedRepositories: [input.repository] });
  const scope = { repository: input.repository, revisions: [input.base, input.head] };

  const result = await runAgentLoop<RevisionComparison>({
    provider,
    connector,
    system: COMPARISON_SYSTEM_PROMPT,
    userMessage: comparisonUserMessage(input),
    submitTool: {
      name: "submit_comparison",
      description: "Submit the final structured revision comparison. Call exactly once when done.",
      schema: RevisionComparison,
    },
    validate: (cmp, toolCalls) => {
      const problems: string[] = [];
      const diffed = toolCalls.some((c) => {
        const a = c.arguments as Record<string, unknown>;
        return c.name === "get_repository_diff" && c.ok && a.base === input.base && a.head === input.head;
      });
      if (!diffed) problems.push(`you must inspect the real source diff: call get_repository_diff with base "${input.base}" and head "${input.head}" before submitting`);
      const checks = validateCitations(connector, cmp.sourceReferences as SourceReference[], scope);
      return [...problems, ...citationProblems(checks, (i) => `sourceReferences[${i}]`)];
    },
    budgets: options.budgets ?? budgetsFromEnv(),
    onEvent: options.onEvent,
  });

  return {
    kind: "comparison",
    runId: `cmp_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`,
    startedAt,
    input,
    prompt: PROMPT_FINGERPRINT,
    result,
    citations: summarizeCitations(validateCitations(connector, result.submission?.sourceReferences ?? [], scope)),
  };
}
