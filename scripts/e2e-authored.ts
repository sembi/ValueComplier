/**
 * Deterministic workflow stages with OWNER-AUTHORED structured policies and USER-AUTHORED
 * scenarios (no LLM): approve (signed) → execute the real application → independent expectation →
 * Stripe sandbox (app-emitted usage) → bounded polling → reconciliation → regression.
 * Evidence is labelled "authored_without_llm". Usage: npm run e2e:authored -- --app creditstack
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { approvePolicy, describePolicy, verifyApprovedPolicy } from "../lib/compiler/compile";
import { assessVerifiability } from "../lib/compiler/capabilities";
import { executeAppLevel, type AcceptanceScenario, type AppLevelResult } from "../lib/compiler/run";
import { checkStripe, reconcileReceipt, submitToStripe, type Reconciliation, type StripeReceipt, type StripeStatus } from "../lib/compiler/billing";
import { runAcrossRevisions } from "../lib/compiler/regress";
import { POLICY_SCHEMA_VERSION, type CommercialPolicy } from "../lib/compiler/policy";
import type { Signed } from "../lib/compiler/signing";

const APP = process.argv[process.argv.indexOf("--app") + 1];
const cfg = JSON.parse(fs.readFileSync(path.join("scripts/e2e/authored", `${APP}.json`), "utf8"));
const log = (...a: unknown[]) => console.log(...a);

async function main() {
  const runRef = `e2ea_${APP}_${Date.now().toString(36)}_${crypto.randomBytes(2).toString("hex")}`;
  const started = Date.now();
  const policies: Record<string, CommercialPolicy> = {};
  for (const p of cfg.policies) {
    const draft: CommercialPolicy = {
      schemaVersion: POLICY_SCHEMA_VERSION,
      policyId: `pol_${crypto.randomBytes(5).toString("hex")}`,
      version: 1,
      status: "draft",
      promise: cfg.promise,
      repository: cfg.repository,
      revision: cfg.revision,
      investigation: { runId: "none (owner-authored policy)", recorded: true, mode: "none" },
      decisions: p.decisions.map((answer: string, i: number) => ({ index: i + 1, answer, status: "approved" })),
      decisionsApplied: p.decisionsApplied,
      billableEntity: p.billableEntity,
      rules: p.rules,
      evidence: [],
      unresolved: [],
      verifiability: assessVerifiability(p.rules, cfg.repository, cfg.revision),
      createdAt: new Date().toISOString(),
    };
    const signed: Signed<CommercialPolicy> = approvePolicy(draft);
    policies[p.name] = verifyApprovedPolicy(signed);
    describePolicy(policies[p.name]).forEach((l) => log(`  ${l}`));
  }
  const suite: AcceptanceScenario[] = cfg.scenarios;

  log(`\n[app] ${cfg.repository}@${cfg.revision}`);
  const app: Record<string, AppLevelResult[]> = {};
  for (const [name, policy] of Object.entries(policies)) {
    app[name] = suite.map((s) => executeAppLevel(policy, s, cfg.revision));
    for (const r of app[name])
      log(`  ${name.padEnd(20)} ${r.scenarioId.padEnd(28)} expected ${r.expected?.units} (${r.expected?.charges.totalCents}¢)  app ${r.app?.units} (${r.app?.charges?.totalCents}¢) → ${r.verdict}`);
  }

  const regression = Object.fromEntries(
    (cfg.regression.policies as string[]).map((n) => [n, runAcrossRevisions(policies[n], suite, cfg.regression.base, cfg.regression.head)]),
  );
  for (const [n, out] of Object.entries(regression))
    for (const row of out.rows) log(`  regress ${n} ${row.scenarioId.padEnd(28)} ${row.base.verdict} → ${row.head.verdict} = ${row.change} ${row.note}`);

  type Case = { policy: string; app: AppLevelResult; receipt?: Signed<StripeReceipt>; status?: StripeStatus; reconciliation?: Reconciliation; history: string[] };
  const cases: Case[] = (cfg.stripePolicies as string[]).flatMap((n) => app[n].filter((r) => r.app).map((r) => ({ policy: n, app: r, history: [] as string[] })));
  for (const c of cases) c.receipt = await submitToStripe(runRef, c.app);
  for (let i = 1; i <= 24; i++) {
    const open = cases.filter((c) => !c.status || c.status.status === "pending");
    if (!open.length) break;
    for (const c of open) {
      c.status = await checkStripe(c.receipt!);
      c.history.push(`${c.status.checkedAt} ${c.status.status} ${c.status.aggregate ?? ""}`);
    }
    if (cases.every((c) => c.status && c.status.status !== "pending")) break;
    await new Promise((r) => setTimeout(r, 10_000));
  }
  log(`\n[stripe] ${cases.length} case(s)`);
  for (const c of cases) {
    c.reconciliation = reconcileReceipt(c.receipt!, c.status!);
    const s = c.status!;
    log(`  ${c.policy.padEnd(20)} ${c.app.scenarioId.padEnd(28)} app ${c.app.app?.units}  stripe ${s.aggregate}/${s.metered?.quantity}  metered ${s.metered?.amount}¢ + fixed ${s.fixed?.amount}¢  → ${c.reconciliation.outcome}`);
  }
  const file = path.join("evidence", "e2e", `${runRef}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    JSON.stringify(
      {
        label: "AUTHORED WITHOUT LLM — owner-authored structured policies and user-authored scenarios; real application, real Stripe sandbox (invoice previews)",
        mode: "authored_without_llm",
        runRef,
        startedAt: new Date(started).toISOString(),
        durationMs: Date.now() - started,
        policies: Object.fromEntries(Object.entries(policies).map(([k, v]) => [k, v])),
        suite,
        appLevel: app,
        regression,
        stripe: cases.map(({ app: a, ...rest }) => ({ ...rest, scenarioId: a.scenarioId, appVerdict: a.verdict })),
      },
      null,
      2,
    ) + "\n",
  );
  log(`evidence: ${file}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
