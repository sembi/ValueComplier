/**
 * End-to-end ValueCompiler workflow (development harness; same library functions as the API):
 *
 *   investigate (fresh, or a labelled recorded run) → compile policy from the owner's decisions
 *   (real LLM) → approve (signed) → AI-generated acceptance tests (real LLM) → execute the real
 *   application → independent expectation → Stripe sandbox (app-emitted usage only) → bounded
 *   polling → three-layer reconciliation → regression on another revision.
 *
 * The harness approves the compiled policy and the generated suite on behalf of the commercial
 * owner whose decisions are written in scripts/e2e/decisions/<app>.json; both are printed in plain
 * English and saved, and approval is recorded as "harness".
 *
 * Usage: npm run e2e -- --app reportflow|resolveai|creditstack [--no-stripe]
 *        npm run e2e -- --app <app> --replay evidence/e2e/<earlier run>.json
 *   Replay reuses the REAL recorded LLM outputs of an earlier run (investigation, compiled policy
 *   drafts, AI-generated suite) without calling the LLM, re-approves the recorded drafts, and runs the
 *   application, Stripe and reconciliation fresh. Evidence is labelled "replay_of_recorded_llm_outputs".
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { investigate } from "../lib/agent/investigate";
import { writeInvestigationEvidence } from "../lib/agent/evidence";
import type { LoopEvent } from "../lib/agent/loop";
import type { Finding } from "../lib/agent/schemas";
import { approvePolicy, compilePolicy, describePolicy, verifyApprovedPolicy, type InvestigationSource } from "../lib/compiler/compile";
import { generateAcceptanceTests } from "../lib/compiler/tests-gen";
import { executeAppLevel, type AcceptanceScenario, type AppLevelResult } from "../lib/compiler/run";
import { checkStripe, reconcileReceipt, submitToStripe, type Reconciliation, type StripeReceipt, type StripeStatus } from "../lib/compiler/billing";
import { runAcrossRevisions } from "../lib/compiler/regress";
import type { CommercialPolicy } from "../lib/compiler/policy";
import type { Signed } from "../lib/compiler/signing";

interface DecisionFile {
  promise: string;
  investigation: { kind: "fresh"; mode: "quick" | "full"; revision: string } | { kind: "recorded"; evidence: string };
  testRevision: string;
  policies: Array<{ name: string; decisions: string[] }>;
  requests: string[];
  stripePolicies: string[];
  regression?: { base: string; head: string; policies: string[]; stripe: boolean; stripePolicies?: string[] };
}

const arg = (n: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const APP = arg("app") ?? "";
const USE_STRIPE = !process.argv.includes("--no-stripe");
const POLL = { attempts: Number(process.env.POLL_ATTEMPTS ?? 24), intervalMs: Number(process.env.POLL_INTERVAL_MS ?? 10_000) };
const log = (...a: unknown[]) => console.log(...a);
const onEvent = (e: LoopEvent) => {
  if (e.kind === "tool_call" || e.kind === "repair") log(`    ${e.kind === "repair" ? "↺" : "🔧"} ${e.message.slice(0, 160)}`);
};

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

interface StripeCase {
  label: string;
  policy: string;
  revision: string;
  scenarioId: string;
  app: AppLevelResult;
  receipt?: Signed<StripeReceipt>;
  status?: StripeStatus;
  statusHistory: Array<{ at: string; status: string; aggregate?: number }>;
  reconciliation?: Reconciliation;
  error?: string;
}

async function stripeStage(runRef: string, cases: StripeCase[]) {
  await pool(cases, 8, async (c) => {
    try {
      c.receipt = await submitToStripe(runRef, c.app);
    } catch (e) {
      c.error = e instanceof Error ? e.message : String(e);
    }
  });
  for (let attempt = 1; attempt <= POLL.attempts; attempt++) {
    const open = cases.filter((c) => c.receipt && (!c.status || c.status.status === "pending"));
    if (open.length === 0) break;
    await pool(open, 8, async (c) => {
      c.status = await checkStripe(c.receipt!);
      c.statusHistory.push({ at: c.status.checkedAt, status: c.status.status, aggregate: c.status.aggregate });
    });
    const pending = cases.filter((c) => c.status?.status === "pending").length;
    log(`  stripe poll ${attempt}: ${cases.length - pending}/${cases.length} settled or final`);
    if (pending === 0) break;
    await new Promise((r) => setTimeout(r, POLL.intervalMs));
  }
  for (const c of cases) if (c.receipt && c.status) c.reconciliation = reconcileReceipt(c.receipt, c.status);
}

async function main() {
  if (!["reportflow", "resolveai", "creditstack"].includes(APP)) throw new Error("--app reportflow|resolveai|creditstack");
  const cfg = JSON.parse(fs.readFileSync(path.join("scripts/e2e/decisions", `${APP}.json`), "utf8")) as DecisionFile;
  const REPLAY = arg("replay");
  const runRef = `e2e_${APP}_${Date.now().toString(36)}_${crypto.randomBytes(2).toString("hex")}`;
  const started = Date.now();
  const record: Record<string, unknown> = { label: "END-TO-END RUN (real OpenAI + real Stripe sandbox; invoice PREVIEWS)", runRef, app: APP, startedAt: new Date().toISOString(), decisionFile: cfg };
  const usage: Array<{ stage: string; tokens: number; ms: number; status: string }> = [];

  let source: InvestigationSource;
  const policies: Record<string, { signed: Signed<CommercialPolicy>; policy: CommercialPolicy }> = {};
  let suite: AcceptanceScenario[];
  if (REPLAY) {
    const prev = JSON.parse(fs.readFileSync(REPLAY, "utf8"));
    if (prev.app !== APP) throw new Error(`replay file is for ${prev.app}`);
    const invEv = JSON.parse(fs.readFileSync(path.join("evidence", "investigations", `${prev.investigation.runId}.json`), "utf8"));
    source = { runId: invEv.runId, recorded: true, mode: invEv.mode ?? "full", repository: invEv.input.repository, revision: invEv.input.revision, findings: invEv.result.submission.findings };
    for (const c of prev.compilation as Array<{ name: string; draft?: CommercialPolicy }>) {
      if (!c.draft) continue;
      const signed = approvePolicy(c.draft);
      policies[c.name] = { signed, policy: verifyApprovedPolicy(signed) };
    }
    suite = prev.suite;
    record.mode = "replay_of_recorded_llm_outputs";
    record.replayOf = { file: REPLAY, runRef: prev.runRef, startedAt: prev.startedAt };
    record.investigation = prev.investigation;
    record.compilation = prev.compilation;
    record.policies = Object.fromEntries(Object.entries(policies).map(([k, v]) => [k, v.signed]));
    record.suite = suite;
    log(`\n[REPLAY] recorded LLM outputs from ${prev.runRef}: investigation ${source.runId} (recorded), ${Object.keys(policies).length} re-approved recorded policy draft(s), ${suite.length} recorded AI-generated scenario(s). No LLM calls.`);
    for (const { policy } of Object.values(policies)) describePolicy(policy).forEach((l) => log(`  ${l}`));
  } else {
  // 1. Investigation (fresh or recorded — labelled).
  log(`\n[1] Investigation (${cfg.investigation.kind})`);
  if (cfg.investigation.kind === "fresh") {
    const inv = await investigate({ promise: cfg.promise, productDescription: APP, repository: APP, revision: cfg.investigation.revision }, { mode: cfg.investigation.mode, onEvent });
    writeInvestigationEvidence(inv);
    usage.push({ stage: "investigation", tokens: inv.result.usage.totalTokens, ms: inv.result.durationMs, status: inv.result.status });
    if (!inv.result.submission) throw new Error(`investigation failed: ${inv.result.status} ${inv.result.failures.join("; ")}`);
    source = { runId: inv.runId, recorded: false, mode: inv.mode, repository: APP, revision: cfg.investigation.revision, findings: inv.result.submission.findings };
    log(`  fresh ${inv.mode} run ${inv.runId}: ${source.findings.length} findings, citations ${inv.citations.valid}/${inv.citations.total}, ${inv.result.usage.totalTokens} tokens, ${(inv.result.durationMs / 1000).toFixed(0)}s`);
  } else {
    const ev = JSON.parse(fs.readFileSync(cfg.investigation.evidence, "utf8"));
    source = { runId: ev.runId, recorded: true, mode: ev.mode ?? "full", repository: ev.input.repository, revision: ev.input.revision, findings: ev.result.submission.findings as Finding[] };
    log(`  RECORDED run ${ev.runId} (${ev.startedAt}), ${source.findings.length} findings — not a fresh investigation`);
  }
  source.findings.forEach((f, i) => log(`   ${i + 1}. [${f.category}] ${f.title}`));
  record.investigation = { runId: source.runId, recorded: source.recorded, mode: source.mode, revision: source.revision, findings: source.findings.map((f) => ({ title: f.title, category: f.category, evidenceType: f.evidenceType })) };

  // 2. Compile + approve each policy.
  const compileRecords: unknown[] = [];
  for (const p of cfg.policies) {
    log(`\n[2] Compile policy "${p.name}" from ${p.decisions.length} decision(s)`);
    const run = await compilePolicy({ promise: cfg.promise, investigation: source, decisions: p.decisions }, { onEvent });
    usage.push({ stage: `compile:${p.name}`, tokens: run.result.usage.totalTokens, ms: run.result.durationMs, status: run.result.status });
    compileRecords.push({ name: p.name, status: run.result.status, repairRounds: run.result.repairRounds, problems: run.problems, failures: run.result.failures, draft: run.draft });
    if (!run.draft) {
      log(`  ✗ no valid draft: ${run.problems.join("; ") || run.result.failures.join("; ")}`);
      continue;
    }
    describePolicy(run.draft).forEach((l) => log(`  ${l}`));
    const signed = approvePolicy(run.draft);
    policies[p.name] = { signed, policy: verifyApprovedPolicy(signed) };
    log(`  ✓ approved by harness on behalf of the owner (hash ${policies[p.name].policy.hash?.slice(0, 12)})`);
  }
  record.compilation = compileRecords;
  record.policies = Object.fromEntries(Object.entries(policies).map(([k, v]) => [k, v.signed]));
  const first = Object.values(policies)[0];
  if (!first) throw new Error("no policy could be compiled");

  // 3. AI-generated acceptance tests (using the first approved policy; same suite reused for others).
  log(`\n[3] Generate acceptance tests (requests: ${cfg.requests.length})`);
  const gen = await generateAcceptanceTests({ policy: first.policy, findings: source.findings, revision: cfg.testRevision, requests: cfg.requests }, { onEvent });
  usage.push({ stage: "test_generation", tokens: gen.result.usage.totalTokens, ms: gen.result.durationMs, status: gen.result.status });
  record.testGeneration = { status: gen.result.status, repairRounds: gen.result.repairRounds, failures: gen.result.failures, residualProblems: gen.result.residualProblems };
  suite = gen.scenarios;
  record.suite = suite;
  if (suite.length === 0) throw new Error(`test generation failed: ${gen.result.status} ${gen.result.residualProblems.join("; ")}`);
  suite.forEach((s, i) => log(`  ${i + 1}. [${s.purpose}] ${s.id}: ${s.plainEnglish}`));
  log(`  ✓ ${suite.length} AI-generated scenarios approved by harness`);
  }

  // 4. Application-level execution per policy.
  log(`\n[4] Execute on ${APP}@${cfg.testRevision}`);
  const appResults: Record<string, AppLevelResult[]> = {};
  for (const [name, { policy }] of Object.entries(policies)) {
    appResults[name] = suite.map((s) => executeAppLevel(policy, s, cfg.testRevision));
    for (const r of appResults[name])
      log(`  ${name.padEnd(24)} ${r.scenarioId.padEnd(34)} expected ${String(r.expected?.units ?? "-").padStart(4)} (${r.expected?.charges.totalCents ?? "-"}¢)  app ${String(r.app?.units ?? "-").padStart(4)}  → ${r.verdict}${r.discrepancies.length ? `  [${r.discrepancies.map((d) => `step ${d.step} ${d.action}: exp ${d.expectedUnits} app ${d.appUnits}`).join("; ")}]` : ""}`);
  }
  record.appLevel = appResults;

  // 5. Regression (application level).
  let regression: Record<string, ReturnType<typeof runAcrossRevisions>> = {};
  if (cfg.regression) {
    log(`\n[5] Regression ${cfg.regression.base} → ${cfg.regression.head}`);
    for (const name of cfg.regression.policies.filter((n) => policies[n])) {
      const out = runAcrossRevisions(policies[name].policy, suite, cfg.regression.base, cfg.regression.head);
      regression[name] = out;
      for (const row of out.rows) log(`  ${name.padEnd(24)} ${row.scenarioId.padEnd(34)} ${row.base.verdict} → ${row.head.verdict}  = ${row.change}`);
      log(`  source changes: ${out.sourceChanges.map((c) => `${c.status} ${c.path}`).join(", ")}`);
    }
    record.regression = regression;
  }

  // 6. Stripe stage (application-emitted usage only) + reconciliation.
  const cases: StripeCase[] = [];
  if (USE_STRIPE) {
    for (const name of cfg.stripePolicies.filter((n) => appResults[n]))
      for (const r of appResults[name]) if (r.app && r.expected) cases.push({ label: "main", policy: name, revision: cfg.testRevision, scenarioId: r.scenarioId, app: r, statusHistory: [] });
    if (cfg.regression?.stripe)
      for (const name of (cfg.regression.stripePolicies ?? []).filter((n) => regression[n]))
        for (const row of regression[name].rows)
          if (row.base.app && row.base.expected) cases.push({ label: "regression_base", policy: name, revision: cfg.regression.base, scenarioId: row.scenarioId, app: row.base, statusHistory: [] });
    log(`\n[6] Stripe sandbox: ${cases.length} isolated case(s)`);
    await stripeStage(runRef, cases);
    for (const c of cases)
      log(
        `  ${c.label.padEnd(16)} ${c.policy.padEnd(22)} ${c.revision} ${c.scenarioId.padEnd(34)} app ${String(c.app.app?.units).padStart(4)}  stripe ${String(c.status?.aggregate ?? "?").padStart(4)}/${String(c.status?.metered?.quantity ?? "?").padEnd(4)} ${c.status?.metered ? `${c.status.metered.amount}¢${c.status.fixed ? `+${c.status.fixed.amount}¢` : ""}` : ""}  → ${c.reconciliation?.outcome ?? c.error}`,
      );
  }
  record.stripe = cases.map(({ app, ...rest }) => ({ ...rest, appVerdict: app.verdict }));

  const outcomes = cases.reduce<Record<string, number>>((m, c) => ((m[c.reconciliation?.outcome ?? "error"] = (m[c.reconciliation?.outcome ?? "error"] ?? 0) + 1), m), {});
  record.summary = { usage, totalTokens: usage.reduce((a, u) => a + u.tokens, 0), durationMs: Date.now() - started, stripeOutcomes: outcomes };
  const dir = path.join("evidence", "e2e");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${runRef}.json`);
  fs.writeFileSync(file, JSON.stringify(record, null, 2) + "\n");
  log(`\nLLM: ${usage.map((u) => `${u.stage} ${u.tokens} tok ${(u.ms / 1000).toFixed(0)}s ${u.status}`).join(" | ")}`);
  log(`Stripe outcomes: ${JSON.stringify(outcomes)}  total ${(Number((record.summary as { durationMs: number }).durationMs) / 1000).toFixed(0)}s`);
  log(`evidence: ${file}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? `${e.name}: ${e.message}` : e);
  process.exit(2);
});
