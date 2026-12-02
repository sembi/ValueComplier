/**
 * ValueCompiler development CLI (end-to-end proof; no UI).
 *
 *   npm run vc -- repos
 *   npm run vc -- investigate --repo reportflow --ref v1.0.0 --promise "$1 per successfully generated report" [--description "..."]
 *   npm run vc -- show --repo reportflow --ref v1.0.0 --path src/billing/usage-metering.ts [--lines 10-30]
 *   npm run vc -- compare --repo resolveai --base v1.1.0 --head v1.2.0 --promise "..." --policy "..."
 *   npm run vc -- scenario --evidence evidence/investigations/inv_xxx.json --finding 1
 *   npm run vc -- findings --evidence evidence/investigations/inv_xxx.json
 *
 * Uses the real runtime LLM (OPENAI_API_KEY / OPENAI_MODEL) and the simulated GitHub MCP connector.
 */
import fs from "node:fs";
import { createRepositoryConnector } from "../lib/repository/connector";
import { investigate, compareRevisions, type InvestigationRun } from "../lib/agent/investigate";
import { proposeAndExecuteScenario } from "../lib/agent/scenario";
import { writeInvestigationEvidence } from "../lib/agent/evidence";
import type { LoopEvent } from "../lib/agent/loop";
import type { Finding } from "../lib/agent/schemas";

const argv = process.argv.slice(2);
const cmd = argv[0];
const opt = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const need = (name: string) => {
  const v = opt(name);
  if (!v) throw new Error(`--${name} is required`);
  return v;
};

const allRepos = () => createRepositoryConnector({ allowedRepositories: ["reportflow", "resolveai"] }).listRepositories();
const description = (repo: string) => opt("description") ?? allRepos().find((r) => r.id === repo)?.description ?? repo;
const onEvent = (e: LoopEvent) => {
  if (e.kind === "tool_call") console.log(`  🔧 ${e.message}`);
  else if (e.kind === "repair") console.log(`  ↺ ${e.message}`);
  else if (process.env.VC_VERBOSE) console.log(`  · ${e.message}`);
};

function printFinding(f: Finding, i: number) {
  console.log(`\n[${i + 1}] ${f.title}  (${f.category}, ${f.evidenceType})`);
  console.log(`    behaviour: ${f.behaviour}`);
  for (const r of f.sourceReferences) console.log(`    ↳ ${r.path}:${r.startLine}-${r.endLine}  ${r.excerpt.split("\n")[0].slice(0, 100)}`);
  console.log(`    scenario: ${f.scenario.description}`);
  for (const it of f.interpretations) console.log(`    • ${it.label}: ${it.financialImplication}`);
  console.log(`    question: ${f.ownerQuestion}`);
  console.log(`    instrumentation: ${f.instrumentation.readiness}; missing: ${f.instrumentation.missingEvidence.join("; ") || "—"}`);
}

function printRunFooter(r: { result: { status: string; model: string; servedModels: string[]; toolCalls: unknown[]; turns: number; usage: { totalTokens: number }; durationMs: number; failures: string[] }; citations: { total: number; valid: number; invalid: number } }) {
  const x = r.result;
  console.log(
    `\nstatus=${x.status} model=${x.servedModels.join(",") || x.model} toolCalls=${x.toolCalls.length} turns=${x.turns} tokens=${x.usage.totalTokens} duration=${(x.durationMs / 1000).toFixed(1)}s citations=${r.citations.valid}/${r.citations.total} valid`,
  );
  if (x.failures.length) console.log(`failures: ${x.failures.join(" | ")}`);
}

async function main() {
  switch (cmd) {
    case "repos": {
      for (const r of allRepos()) console.log(`${r.id}: ${r.description} [${r.revisions.join(", ")}]`);
      return;
    }
    case "show": {
      const repo = need("repo");
      const c = createRepositoryConnector({ allowedRepositories: [repo] });
      const [a, b] = (opt("lines") ?? "").split("-").map(Number);
      const r = c.call("read_repository_file", { repository: repo, revision: need("ref"), path: need("path"), ...(a ? { start_line: a } : {}), ...(b ? { end_line: b } : {}) });
      if (!r.ok) throw new Error(JSON.stringify(r.error));
      console.log(`${r.path} @ ${repo}@${opt("ref")} sha256=${r.sha256}\n${r.content}`);
      return;
    }
    case "investigate": {
      const repo = need("repo");
      const input = { promise: need("promise"), productDescription: description(repo), repository: repo, revision: need("ref") };
      const mode = argv.includes("--quick") ? "quick" : "full";
      console.log(`Investigating ${repo}@${input.revision} (${mode} mode) — promise: "${input.promise}"`);
      const run = await investigate(input, { onEvent, mode });
      const file = writeInvestigationEvidence(run);
      const inv = run.result.submission;
      if (inv) {
        console.log(`\nSummary: ${inv.summary}`);
        if (inv.noAmbiguityFound) console.log(`No ambiguity found: ${inv.noAmbiguityRationale}`);
        inv.findings.forEach(printFinding);
      }
      printRunFooter(run);
      console.log(`evidence: ${file}`);
      if (run.result.status !== "completed") process.exitCode = 1;
      return;
    }
    case "findings": {
      const run = JSON.parse(fs.readFileSync(need("evidence"), "utf8")) as InvestigationRun;
      run.result.submission?.findings.forEach(printFinding);
      return;
    }
    case "compare": {
      const repo = need("repo");
      const input = { promise: need("promise"), approvedPolicy: need("policy"), productDescription: description(repo), repository: repo, base: need("base"), head: need("head") };
      console.log(`Comparing ${repo} ${input.base} → ${input.head}`);
      const run = await compareRevisions(input, { onEvent });
      const file = writeInvestigationEvidence(run);
      const c = run.result.submission;
      if (c) {
        console.log(`\nVerdict: ${c.verdict}\nChange: ${c.changeSummary}\nRationale: ${c.rationale}`);
        for (const b of c.affectedBehaviours) console.log(`  • ${b.customerActivity}: base ${b.baseCharge} → head ${b.headCharge} (allowed: ${b.allowedByPolicy})`);
        for (const r of c.sourceReferences) console.log(`  ↳ ${r.revision} ${r.path}:${r.startLine}-${r.endLine}`);
        if (c.missingEvidence.length) console.log(`  missing evidence: ${c.missingEvidence.join("; ")}`);
      }
      printRunFooter(run);
      console.log(`evidence: ${file}`);
      if (run.result.status !== "completed") process.exitCode = 1;
      return;
    }
    case "scenario": {
      const inv = JSON.parse(fs.readFileSync(need("evidence"), "utf8")) as InvestigationRun;
      const idx = Number(opt("finding") ?? "1") - 1;
      const finding = inv.result.submission?.findings[idx];
      if (!finding) throw new Error(`finding ${idx + 1} not found in ${opt("evidence")}`);
      console.log(`Generating a scenario for: ${finding.title}`);
      const run = await proposeAndExecuteScenario({ repository: inv.input.repository, revision: inv.input.revision, finding }, { onEvent });
      const file = writeInvestigationEvidence(run);
      const p = run.result.submission;
      if (p) {
        console.log(`\nScenario: ${p.title}\n${p.rationale}\nActions:`);
        p.actions.forEach((a, i) => console.log(`  ${i}. ${JSON.stringify(a)}`));
        console.log(`\nPROPOSED assertions (model-generated, NOT approved):`);
        for (const a of p.proposedAssertions) console.log(`  • ${a.interpretation}: ${a.expectedUsageUnits} unit(s) — ${a.reasoning}`);
      }
      if (run.execution) {
        console.log(`\nACTUAL execution through the application runner: status=${run.execution.status}, usage units=${run.execution.usageUnits}`);
        for (const u of run.execution.usage) console.log(`  usage ${u.usageKey} ×${u.quantity} caused by step ${u.causedByStep} (${u.causedByAction})`);
      }
      console.log(`\nstatus=${run.result.status} tokens=${run.result.usage.totalTokens} evidence: ${file}`);
      if (!run.execution || run.execution.status !== "completed") process.exitCode = 1;
      return;
    }
    default:
      console.log("commands: repos | show | investigate | findings | compare | scenario (see scripts/vc.ts header)");
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? `${e.name}: ${e.message}` : e);
  process.exit(2);
});
