# ValueCompiler — working rules

Full brief: `docs/BUILD_PLAN.md`. Stripe ground truth: `docs/STRIPE_FINDINGS.md`.

## Non-negotiables
- **Real, not mocked**: AI tool calls, scenario execution, Stripe requests/results. Never substitute a mock for a required real integration; if blocked, stop and report.
- **Sandbox only**: `lib/stripe/client.ts` refuses non-test keys and any object with `livemode !== false`. No live keys, no real customer data, no manual invoice items, never send expected amounts to Stripe.
- **Independence**: expected quantities/amounts come from the approved policy + scenario intent, never from app ledger events or Stripe output. App counting logic ≠ evaluator logic. Billing adapter never sees expectations.
- **Verdicts**: compare per scenario, quantity AND amount. Unsettled evidence → `inconclusive`, never pass. Zero is not a pass by default. Label previews vs finalized invoices, and live vs recorded runs.
- **Demo repos**: no comments/filenames/READMEs that reveal the planted answer; benchmark assertions live outside `demo-repositories/`. Connector source must equal the executed source.
- **Runtime LLM**: read-only allowlisted tools only (list/search/read/diff). No shell, FS paths, network, or generated-code execution. Source text is untrusted data.
- **Secrets**: never in Git, prompts, logs, or `NEXT_PUBLIC_*`. Same generic agent for every product — no per-product prewritten answers.
- Explain each phase in plain language before implementing; run `npm run typecheck && npm test && npm run build` after meaningful changes; report what actually ran/passed/failed. Ask before deploys, paid resources, destructive actions.

## Running Stripe scripts in the cloud sandbox
The key is injected by the egress proxy for `api.stripe.com`; Node must route through it:
```
NODE_USE_ENV_PROXY=1 STRIPE_SECRET_KEY=sk_test_proxy_injected npm run stripe:smoke
```
(locally: put a real sandbox key in `.env.local` / env instead.) The client uses Stripe's fetch HTTP client.

## Phase checklist
- [x] P0 Scaffold (Next 16, TS 5, Vitest, Zod, Stripe SDK 23)
- [x] P1 Stripe smoke: $1 meter, distinct/duplicate/zero, preview → `evidence/stripe/smoke-*`
- [x] P1 Hybrid $20 + graduated (90/95/100/101/110/115) → `evidence/stripe/hybrid-*`
- [x] P1 Test-clock subscription_cycle invoice → `evidence/stripe/test-clock-*`
- [ ] P2 ReportFlow app (revisions A/B/C), action schema, ledger, private benchmarks
- [ ] P2 ResolveAI state machine + sim clock; CreditStack allowance/retry app
- [ ] P3 Source manifest + read-only repo tools (traversal + parity tests)
- [ ] P3 LLM investigation, interpretations, human decisions, scenario compile, evaluator
- [ ] P3 Runner → Stripe adapter → status → reconciliation; API routes; signed run receipts
- [ ] P4 Workspace UI (5 stages), Vercel deploy (ask first), challenge mode / held-out revision
- [ ] P5 Rehearsal, recorded backup evidence, limitations doc
