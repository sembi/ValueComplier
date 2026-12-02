/**
 * Targeted private evaluation suites (real runtime LLM), so the full Phase 3 suite is not re-run
 * for small changes. Every run is recorded and scored; nothing is retried until it passes.
 *
 *   npm run eval:targeted -- --suite comparison-v2 [--runs 2]
 *   npm run eval:targeted -- --suite quick [--products reportflow,resolveai]
 *   npm run eval:targeted -- --suite creditstack [--runs 2]
 *
 * Raw runs → evidence/investigations/<runId>.json; private scores → evals/investigation/results/.
 */
import fs from "node:fs";
import path from "node:path";
import { compareRevisionsV2, investigate, type ComparisonV2Run, type InvestigationRun } from "../lib/agent/investigate";
import { writeInvestigationEvidence } from "../lib/agent/evidence";
import { getRuntimeProvider } from "../lib/agent/llm";
import { createRepositoryConnector } from "../lib/repository/connector";
import type { CriterionResult } from "../evals/investigation/criteria";
import {
  COMPARISON_V2_CASES,
  CREDITSTACK_COMPARISON_CASES,
  CREDITSTACK_INVESTIGATION_CASE,
  QUICK_CASES,
  commonChecks,
  scoreComparisonV2,
  type ComparisonV2Case,
} from "../evals/investigation/criteria-v2";

const opt = (n: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const SUITE = opt("suite") ?? "";
const RUNS = Number(opt("runs") ?? 2);
const CONCURRENCY = Number(opt("concurrency") ?? 4);

const descriptions = Object.fromEntries(
  createRepositoryConnector({ allowedRepositories: ["reportflow", "resolveai", "creditstack"] })
    .listRepositories()
    .map((r) => [r.id, r.description]),
);

type InvCase = { id: string; repository: string; revision: string; promise: string; score: (i: NonNullable<InvestigationRun["result"]["submission"]>) => CriterionResult[] };
type Job = { kind: "inv"; c: InvCase; i: number; mode: "full" | "quick" } | { kind: "cmp"; c: ComparisonV2Case; i: number };

function jobsFor(suite: string): Job[] {
  switch (suite) {
    case "comparison-v2":
      return COMPARISON_V2_CASES.flatMap((c) => Array.from({ length: RUNS }, (_, i) => ({ kind: "cmp" as const, c, i: i + 1 })));
    case "quick": {
      const products = opt("products")?.split(",");
      return QUICK_CASES.filter((c) => !products || products.includes(c.repository)).map((c) => ({ kind: "inv" as const, c: c as unknown as InvCase, i: 1, mode: "quick" as const }));
    }
    case "creditstack":
      return [
        ...Array.from({ length: RUNS }, (_, i) => ({ kind: "inv" as const, c: CREDITSTACK_INVESTIGATION_CASE as unknown as InvCase, i: i + 1, mode: "full" as const })),
        ...Array.from({ length: RUNS }, (_, i) => ({ kind: "cmp" as const, c: CREDITSTACK_COMPARISON_CASES[0], i: i + 1 })),
        { kind: "cmp" as const, c: CREDITSTACK_COMPARISON_CASES[1], i: 1 },
      ];
    default:
      throw new Error("--suite must be one of: comparison-v2, quick, creditstack");
  }
}

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

function summary(run: InvestigationRun | ComparisonV2Run, caseId: string, runIndex: number, file: string) {
  const r = run.result;
  return {
    case: caseId,
    runIndex,
    runId: run.runId,
    evidenceFile: path.relative(process.cwd(), file),
    status: r.status,
    model: r.model,
    servedModels: r.servedModels,
    toolCalls: r.toolCalls.length,
    turns: r.turns,
    repairRounds: r.repairRounds,
    tokens: { input: r.usage.inputTokens, cachedInput: r.usage.cachedInputTokens, output: r.usage.outputTokens, reasoning: r.usage.reasoningTokens, total: r.usage.totalTokens },
    durationMs: r.durationMs,
    failures: r.failures,
    citations: { total: run.citations.total, valid: run.citations.valid, invalid: run.citations.invalid },
  };
}

async function main() {
  const provider = getRuntimeProvider();
  const startedAt = new Date().toISOString();
  const jobs = jobsFor(SUITE);
  console.log(`suite=${SUITE} model=${provider.model} jobs=${jobs.length} concurrency=${CONCURRENCY}`);

  const results = await pool(jobs, CONCURRENCY, async (job) => {
    if (job.kind === "inv") {
      const run = await investigate(
        { promise: job.c.promise, productDescription: descriptions[job.c.repository], repository: job.c.repository, revision: job.c.revision },
        { provider, mode: job.mode },
      );
      const file = writeInvestigationEvidence(run);
      const inv = run.result.submission;
      const criteria: CriterionResult[] = inv
        ? [...job.c.score(inv), ...commonChecks(inv.findings, run.citations, run.result.residualProblems, [inv.summary])]
        : [{ id: "completed", capability: "accurate_citations", description: "Run produced a valid investigation", passed: false, required: true, evidence: run.result.status }];
      const passed = run.result.status === "completed" && criteria.filter((c) => c.required).every((c) => c.passed);
      const s = {
        ...summary(run, job.c.id, job.i, file),
        mode: job.mode,
        findings: inv?.findings.map((f) => ({ title: f.title, category: f.category, evidenceType: f.evidenceType, citations: f.sourceReferences.length })),
        criteria,
        passed,
      };
      console.log(`${passed ? "PASS" : "FAIL"} ${job.c.id}#${job.i} (${job.mode}) status=${s.status} findings=${inv?.findings.length ?? "-"} citations=${s.citations.valid}/${s.citations.total} tools=${s.toolCalls} tokens=${s.tokens.total} (cached ${s.tokens.cachedInput}) ${(s.durationMs / 1000).toFixed(0)}s ${criteria.filter((c) => !c.passed).map((c) => `✗${c.id}`).join(" ")}`);
      return s;
    }
    const run = await compareRevisionsV2(
      { promise: job.c.promise, approvedPolicy: job.c.approvedPolicy, productDescription: descriptions[job.c.repository], repository: job.c.repository, base: job.c.base, head: job.c.head },
      { provider },
    );
    const file = writeInvestigationEvidence(run);
    const cmp = run.result.submission;
    const criteria: CriterionResult[] = cmp
      ? [...scoreComparisonV2(job.c, cmp), ...commonChecks([], run.citations, run.result.residualProblems, [cmp.complianceRationale, cmp.changeSummary])]
      : [{ id: "completed", capability: job.c.capability, description: "Run produced a valid comparison", passed: false, required: true, evidence: run.result.status }];
    const passed = run.result.status === "completed" && criteria.filter((c) => c.required).every((c) => c.passed);
    const s = { ...summary(run, job.c.id, job.i, file), impacts: cmp?.commercialImpacts.map((i) => i.kind), compliance: cmp?.policyCompliance, criteria, passed };
    console.log(`${passed ? "PASS" : "FAIL"} ${job.c.id}#${job.i} impacts=${s.impacts?.join("+") ?? "-"} compliance=${s.compliance ?? "-"} citations=${s.citations.valid}/${s.citations.total} tools=${s.toolCalls} tokens=${s.tokens.total} (cached ${s.tokens.cachedInput}) ${(s.durationMs / 1000).toFixed(0)}s ${criteria.filter((c) => !c.passed).map((c) => `✗${c.id}`).join(" ")}`);
    return s;
  });

  const totals = results.reduce((t, r) => ({ tokens: t.tokens + r.tokens.total, ms: t.ms + r.durationMs, runs: t.runs + 1, passed: t.passed + (r.passed ? 1 : 0) }), { tokens: 0, ms: 0, runs: 0, passed: 0 });
  const dir = path.join(process.cwd(), "evals", "investigation", "results");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `targeted-${SUITE}-${startedAt.replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(file, JSON.stringify({ label: "PRIVATE targeted evaluation scores", suite: SUITE, startedAt, finishedAt: new Date().toISOString(), model: provider.model, totals, results }, null, 2) + "\n");
  console.log(`\nruns passed ${totals.passed}/${totals.runs}; tokens ${totals.tokens}; summed duration ${(totals.ms / 1000).toFixed(0)}s\nscores: ${path.relative(process.cwd(), file)}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
