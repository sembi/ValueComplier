/**
 * Private investigation evaluation (real runtime LLM).
 *  - N independent investigations per product (same system prompt + tool definitions)
 *  - M runs per revision-comparison case (incl. a commercially neutral change)
 * Every run is recorded and scored; nothing is retried until it passes or dropped.
 * Raw run evidence → evidence/investigations/<runId>.json (no criteria inside).
 * Scores (private) → evals/investigation/results/eval-<ts>.json.
 * Usage: npm run eval:investigations [-- --runs 3 --comparison-runs 2 --concurrency 4]
 */
import fs from "node:fs";
import path from "node:path";
import { compareRevisions, investigate, type ComparisonRun, type InvestigationRun } from "../lib/agent/investigate";
import { writeInvestigationEvidence } from "../lib/agent/evidence";
import { getRuntimeProvider } from "../lib/agent/llm";
import { createRepositoryConnector } from "../lib/repository/connector";
import { COMPARISON_CASES, INVESTIGATION_CASES, commonChecks, scoreComparison, type CriterionResult } from "../evals/investigation/criteria";

const arg = (n: string, d: number) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? Number(process.argv[i + 1]) : d;
};
const RUNS = arg("runs", 3);
const CMP_RUNS = arg("comparison-runs", 2);
const CONCURRENCY = arg("concurrency", 4);

const descriptions = Object.fromEntries(
  createRepositoryConnector({ allowedRepositories: ["reportflow", "resolveai"] })
    .listRepositories()
    .map((r) => [r.id, r.description]),
);

interface ScoredRun {
  case: string;
  runIndex: number;
  runId: string;
  evidenceFile: string;
  status: string;
  model: string;
  servedModels: string[];
  toolCalls: number;
  turns: number;
  repairRounds: number;
  tokens: { input: number; output: number; reasoning: number; total: number };
  durationMs: number;
  failures: string[];
  citations: { total: number; valid: number; invalid: number };
  findings?: Array<{ title: string; category: string; evidenceType: string }>;
  verdict?: string;
  criteria: CriterionResult[];
  passed: boolean;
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

function base(run: InvestigationRun | ComparisonRun, caseId: string, runIndex: number, file: string) {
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
    tokens: { input: r.usage.inputTokens, output: r.usage.outputTokens, reasoning: r.usage.reasoningTokens, total: r.usage.totalTokens },
    durationMs: r.durationMs,
    failures: r.failures,
    citations: { total: run.citations.total, valid: run.citations.valid, invalid: run.citations.invalid },
  };
}

async function main() {
  const provider = getRuntimeProvider(); // fail fast if not configured
  const startedAt = new Date().toISOString();
  type Job = { kind: "inv"; c: (typeof INVESTIGATION_CASES)[number]; i: number } | { kind: "cmp"; c: (typeof COMPARISON_CASES)[number]; i: number };
  const jobs: Job[] = [
    ...INVESTIGATION_CASES.flatMap((c) => Array.from({ length: RUNS }, (_, i) => ({ kind: "inv" as const, c, i: i + 1 }))),
    ...COMPARISON_CASES.flatMap((c) => Array.from({ length: CMP_RUNS }, (_, i) => ({ kind: "cmp" as const, c, i: i + 1 }))),
  ];
  console.log(`model=${provider.model} jobs=${jobs.length} concurrency=${CONCURRENCY}`);

  const results: ScoredRun[] = await pool(jobs, CONCURRENCY, async (job): Promise<ScoredRun> => {
    if (job.kind === "inv") {
      const run = await investigate({ promise: job.c.promise, productDescription: descriptions[job.c.repository], repository: job.c.repository, revision: job.c.revision }, { provider });
      const file = writeInvestigationEvidence(run);
      const inv = run.result.submission;
      const criteria: CriterionResult[] = inv
        ? [...job.c.score(inv), ...commonChecks(inv.findings, run.citations, run.result.residualProblems, [inv.summary])]
        : [{ id: "completed", capability: "accurate_citations", description: "Run produced a valid investigation", passed: false, required: true, evidence: run.result.status }];
      const passed = run.result.status === "completed" && criteria.filter((c) => c.required).every((c) => c.passed);
      const s = { ...base(run, job.c.id, job.i, file), findings: inv?.findings.map((f) => ({ title: f.title, category: f.category, evidenceType: f.evidenceType })), criteria, passed };
      console.log(`${passed ? "PASS" : "FAIL"} ${job.c.id}#${job.i} status=${s.status} findings=${inv?.findings.length ?? "-"} citations=${s.citations.valid}/${s.citations.total} tools=${s.toolCalls} tokens=${s.tokens.total} ${(s.durationMs / 1000).toFixed(0)}s  ${criteria.filter((c) => !c.passed).map((c) => `✗${c.id}`).join(" ")}`);
      return s;
    }
    const run = await compareRevisions(
      { promise: job.c.promise, approvedPolicy: job.c.approvedPolicy, productDescription: descriptions[job.c.repository], repository: job.c.repository, base: job.c.base, head: job.c.head },
      { provider },
    );
    const file = writeInvestigationEvidence(run);
    const cmp = run.result.submission;
    const criteria: CriterionResult[] = cmp
      ? [...scoreComparison(job.c, cmp), ...commonChecks([], run.citations, run.result.residualProblems, [cmp.rationale, cmp.changeSummary])]
      : [{ id: "completed", capability: job.c.capability, description: "Run produced a valid comparison", passed: false, required: true, evidence: run.result.status }];
    const passed = run.result.status === "completed" && criteria.filter((c) => c.required).every((c) => c.passed);
    const s = { ...base(run, job.c.id, job.i, file), verdict: cmp?.verdict, criteria, passed };
    console.log(`${passed ? "PASS" : "FAIL"} ${job.c.id}#${job.i} verdict=${cmp?.verdict ?? "-"} citations=${s.citations.valid}/${s.citations.total} tools=${s.toolCalls} tokens=${s.tokens.total} ${(s.durationMs / 1000).toFixed(0)}s  ${criteria.filter((c) => !c.passed).map((c) => `✗${c.id}`).join(" ")}`);
    return s;
  });

  // Aggregates per criterion and per case.
  const byCriterion: Record<string, { capability: string; required: boolean; passed: number; runs: number }> = {};
  for (const r of results)
    for (const c of r.criteria) {
      const k = `${r.case}:${c.id}`;
      byCriterion[k] ??= { capability: c.capability, required: c.required, passed: 0, runs: 0 };
      byCriterion[k].runs++;
      if (c.passed) byCriterion[k].passed++;
    }
  const totals = results.reduce(
    (t, r) => ({ tokens: t.tokens + r.tokens.total, ms: t.ms + r.durationMs, runs: t.runs + 1, passed: t.passed + (r.passed ? 1 : 0) }),
    { tokens: 0, ms: 0, runs: 0, passed: 0 },
  );

  const dir = path.join(process.cwd(), "evals", "investigation", "results");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `eval-${startedAt.replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(
    file,
    JSON.stringify({ label: "PRIVATE evaluation scores (criteria not visible to the agent)", startedAt, finishedAt: new Date().toISOString(), model: provider.model, runsPerProduct: RUNS, runsPerComparison: CMP_RUNS, totals, byCriterion, results }, null, 2) + "\n",
  );

  console.log("\nCriterion pass rates:");
  for (const [k, v] of Object.entries(byCriterion)) console.log(`  ${v.required ? "req " : "info"} ${k.padEnd(62)} ${v.passed}/${v.runs}`);
  console.log(`\nruns passed ${totals.passed}/${totals.runs}; total tokens ${totals.tokens}; summed duration ${(totals.ms / 1000).toFixed(0)}s`);
  console.log(`scores: ${path.relative(process.cwd(), file)}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
