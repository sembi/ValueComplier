# ValueCompiler — working rules

Full brief: `docs/BUILD_PLAN.md`. Stripe ground truth: `docs/STRIPE_FINDINGS.md`.

## Non-negotiables
- **Real, not mocked**: AI tool calls, scenario execution, Stripe requests/results. Never substitute a mock for a required real integration; if blocked, stop and report.
- **Sandbox only**: `lib/stripe/client.ts` refuses non-test keys and any object with `livemode !== false`. No live keys, no real customer data, no manual invoice items, never send expected amounts to Stripe.
- **Independence**: expected quantities/amounts come from the approved policy + scenario intent, never from app ledger events or Stripe output. App counting logic ≠ evaluator logic. Billing adapter never sees expectations.
- **Verdicts**: compare per scenario, quantity AND amount. Unsettled evidence → `inconclusive`, never pass. Zero is not a pass by default. Label previews vs finalized invoices, and live vs recorded runs.
- **Demo repos**: no comments/filenames/READMEs that reveal the planted answer; benchmark assertions live outside `demo-repositories/` (in `tests/benchmarks/`). Connector source must equal the executed source.
  - Each revision is a full snapshot in `demo-repositories/<repo>/revisions/<ref>/`, declared in `repository.json` with neutral commit messages and exact `changedFiles`.
  - Demo code imports only relative files and `zod` — never `lib/`, `tests/`, `scripts/`.
  - After editing demo source run `npm run manifest`; `tests/connector` checks parity, diffs and leaks.
  - Never label a revision correct/incorrect in exposed files; never write the pricing promise or its interpretation into a demo repo.
  - Runner: apps may expose optional `events()` (domain facts with actor attribution); keep runner changes additive.
- **Runtime LLM**: read-only allowlisted tools only (list/search/read/diff). No shell, FS paths, network, or generated-code execution. Source text is untrusted data.
  - Connector = simulated GitHub MCP (`lib/repository/connector.ts`): reads only `source-bundle.generated.json` (built from the manifest); session-scoped to allowed repos; never the filesystem.
  - One generic agent (`lib/agent/`): product-agnostic prompts (tested), Zod-validated submit tools, mechanical citation validation, explicit budgets. No canned/fallback output: provider errors fail the run.
  - Never put known findings, benchmark answers or product-specific hints into prompts. Private eval criteria live in `evals/` (never served by the connector); raw run evidence in `evidence/investigations/`.
  - Generated scenarios: actions validated by the app's own schema and executed by the runner; model-proposed assertions stay separate and unapproved.
- **Secrets**: never in Git, prompts, logs, or `NEXT_PUBLIC_*`. Same generic agent for every product — no per-product prewritten answers.
- Explain each phase in plain language before implementing; run `npm run typecheck && npm test && npm run build` after meaningful changes; report what actually ran/passed/failed. Ask before deploys, paid resources, destructive actions.

## Running Stripe scripts in the cloud sandbox
The key is injected by the egress proxy for `api.stripe.com`; Node must route through it:
```
NODE_USE_ENV_PROXY=1 STRIPE_SECRET_KEY=sk_test_proxy_injected npm run stripe:smoke
```
(locally: put a real sandbox key in `.env.local` / env instead.) The client uses Stripe's fetch HTTP client.
Financial verification of sample apps is a separate, slow suite (~1 min Stripe aggregation): `npm run sandbox:reportflow`, `npm run sandbox:resolveai [-- --cases …]`, `npm run sandbox:creditstack`.
`npm test` stays fast and offline (benchmarks run locally through the real runner).

## Running the runtime agent (real OpenAI; key injected by the proxy for `api.openai.com`)
```
export NODE_USE_ENV_PROXY=1 OPENAI_API_KEY=proxy-injected
npm run llm:model-check                 # availability + tool-calling check per candidate model
npm run vc -- investigate --repo reportflow --ref v1.0.0 --promise "$1 per successfully generated report."
npm run vc -- compare --repo resolveai --base v1.1.0 --head v1.2.0 --promise "..." --policy "..."
npm run vc -- scenario --evidence evidence/investigations/<inv_*.json> --finding 2
npm run eval:investigations             # Phase 3 private evaluation (do not re-run for small changes)
npm run eval:targeted -- --suite comparison-v2|quick|creditstack   # targeted suites
npm run analyze:investigations          # efficiency review from existing evidence (no API calls)
```
Use `--quick` on `vc investigate` for bounded demo runs (same validation; never cached).

## Commercial compiler (Phase 5) — see `docs/COMMERCIAL_COMPILER.md`
- Policy dimensions need provenance (`promise` only for prices; `decision:<n>`; else `undecided`). Never default, guess or substitute unsupported semantics.
- Only approved, signed policies execute. The runner never receives the policy or expectations. The evaluator never reads usage records, Stripe or LLM amounts.
- Client-held state (policies, Stripe receipts) is HMAC-signed with `RUN_SIGNING_SECRET` and verified server-side. Meter-event ids include the isolated customer and policy hash.
- Recorded/replayed LLM outputs must be labelled (`recorded`, `replay_of_recorded_llm_outputs`, `authored_without_llm`).
```
npm run e2e -- --app reportflow|resolveai|creditstack      # live: investigate → compile → approve → tests → app → Stripe → reconcile → regress
npm run e2e -- --app <app> --replay evidence/e2e/<run>.json # reuse recorded LLM outputs (labelled), fresh app + Stripe
npm run e2e:authored -- --app creditstack                   # owner-authored policy + user-authored scenarios (no LLM)
```

## Phase checklist
- [x] P0 Scaffold (Next 16, TS 5, Vitest, Zod, Stripe SDK 23)
- [x] P1 Stripe smoke: $1 meter, distinct/duplicate/zero, preview → `evidence/stripe/smoke-*`
- [x] P1 Hybrid $20 + graduated (90/95/100/101/110/115) → `evidence/stripe/hybrid-*`
- [x] P1 Test-clock subscription_cycle invoice → `evidence/stripe/test-clock-*`
- [x] P2 ReportFlow app (v1.0.0/v1.1.0/v1.2.0), action schema, usage ledger → `docs/REPORTFLOW.md`
- [x] P2 Common runner (`lib/runner`), private benchmarks + reference evaluator, `lib/reconciliation`
- [x] P2 ReportFlow → Stripe sandbox suite (18 cases settled; over/under/match verified) → `evidence/stripe/reportflow-*`
- [x] P2 Source manifest + parity/diff/leak tests (connector groundwork)
- [x] P2B ResolveAI (v1.0.0/v1.1.0/v1.2.0 Smart Close, billing unchanged v1.1→v1.2), 4 policies, paired regression → `docs/RESOLVEAI.md`
- [x] P2B ResolveAI → Stripe $2 meter (8 cases settled; $12 vs $6; Smart Close $0 → $2) → `evidence/stripe/resolveai-*`
- [x] P3 Simulated GitHub MCP connector (4 read-only tools, bundle, traversal/scope tests, prod-build route)
- [x] P3 Runtime LLM (OpenAI, model check), generic investigation + revision comparison, citation validation
- [x] P3 Private investigation eval (3 runs/product, 3 comparison cases incl. neutral ReportFlow v1.2.1) → `docs/AI_INVESTIGATION.md`
- [x] P4-PoC AI-generated scenario executed through the runner (`npm run vc -- scenario`)
- [x] P2C ResolveAI agent-discovered behaviours → private benchmarks d1/d2 + Stripe evidence
- [x] P2C Two-axis comparison (impact × compliance), ReportFlow v1.2.2 negative control, targeted evals (7/8)
- [x] P2C Efficiency review + quick mode (54% faster, 34% fewer tokens; principal ambiguity kept)
- [x] P2C CreditStack v1.0.0/v1.1.0 (auto retries, billing unchanged)/v1.2.0, benchmarks, Stripe (11 cases) → `docs/CREDITSTACK.md`
- [x] P2C Same agent on CreditStack: 2/2 investigations + 3/3 comparisons
- [x] P5 Commercial compiler: policy language + provenance, LLM compile, signed approval, independent evaluator (== all benchmarks)
- [x] P5 AI-generated acceptance tests, app-level verdicts, Stripe receipts/polling, 3-layer reconciliation, regression, API routes
- [x] P5 E2E: ReportFlow complete (live + labelled replay); ResolveAI live (inconclusive: vocabulary, since clarified); CreditStack deterministic stages via authored run
- [ ] P5 BLOCKED (OpenAI credits): CreditStack LLM compile + AI-generated tests; ResolveAI re-compile with clarified vocabulary
- [ ] P6 Judge-facing frontend + Vercel deployment (ask first)
- [ ] P3 Runner → Stripe adapter → status → reconciliation; API routes; signed run receipts
- [ ] P4 Workspace UI (5 stages), Vercel deploy (ask first), challenge mode / held-out revision
- [ ] P5 Rehearsal, recorded backup evidence, limitations doc
