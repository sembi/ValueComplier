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
- **Secrets**: never in Git, prompts, logs, or `NEXT_PUBLIC_*`. Same generic agent for every product — no per-product prewritten answers.
- Explain each phase in plain language before implementing; run `npm run typecheck && npm test && npm run build` after meaningful changes; report what actually ran/passed/failed. Ask before deploys, paid resources, destructive actions.

## Running Stripe scripts in the cloud sandbox
The key is injected by the egress proxy for `api.stripe.com`; Node must route through it:
```
NODE_USE_ENV_PROXY=1 STRIPE_SECRET_KEY=sk_test_proxy_injected npm run stripe:smoke
```
(locally: put a real sandbox key in `.env.local` / env instead.) The client uses Stripe's fetch HTTP client.
Financial verification of sample apps is a separate, slow suite (~1 min Stripe aggregation): `npm run sandbox:reportflow`, `npm run sandbox:resolveai`.
`npm test` stays fast and offline (benchmarks run locally through the real runner).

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
- [ ] P2C CreditStack allowance/retry app ($20 + 100 included + $0.20)
- [ ] P3 Read-only repo tools on top of the manifest (list/search/read/diff, traversal tests)
- [ ] P3 LLM investigation, interpretations, human decisions, scenario compile, evaluator
- [ ] P3 Runner → Stripe adapter → status → reconciliation; API routes; signed run receipts
- [ ] P4 Workspace UI (5 stages), Vercel deploy (ask first), challenge mode / held-out revision
- [ ] P5 Rehearsal, recorded backup evidence, limitations doc
