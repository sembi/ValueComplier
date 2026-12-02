# ValueCompiler — hackathon build brief

**Track:** Usage-Based  
**Tagline:** Ship pricing like you ship code.  
**Target:** December 5, 2026 showcase  
**Developer workflow:** Claude Code, Next.js, TypeScript, Vercel, simulated GitHub MCP, actual Stripe sandbox.

## 1. Product and success criteria

ValueCompiler helps a PM answer: will our billing system charge customers what we promised them? A PM describes a pricing promise and selects an application repository. An LLM investigates real source files through read-only tools, identifies alternative commercially reasonable interpretations, and cites source locations. A human approves or defers each decision. The agent proposes executable scenario definitions and expected billing assertions for approval. A separate application runner executes its own business logic and submits usage to Stripe. Reconcile the approved expectations, application event ledger, and real Stripe billing evidence. Persist approved tests so they can run against a different revision.

The demo must allow a judge to choose any ready sample application and its commercial policy before seeing the billing verdict. It must be possible for an existing implementation to pass. At least one independently authored, held-out revision or scenario should be attempted. No claim of blind validation unless that independence actually exists.

Simulated: companies, customers, application business activity, repository connectivity. Real: executable source, AI tool calls, human decisions, scenario execution, Stripe requests and billing results, deployed Vercel app. Clearly distinguish previews from actual invoices and live from recorded sandbox runs.

## 2. Three demo repositories (the cornerstone)

Build small realistic applications, not three full SaaS frontends. Each has a README, entities, services, domain events, billing code, normal non-billing logic, revision snapshots, and a runnable action interface. Source visible to the connector must be the exact source compiled into the selected runner. Do not write comments, filenames or README sections that reveal the planted commercial answer. Keep benchmark assertions outside the repository exposed to the runtime investigator.

All amounts below are synthetic, benchmark expectations under the stated rules, not observed Stripe results.

### ReportFlow — billable identity

Promise: $1 per successfully generated report. Judge chooses per original request that succeeds, or per successful execution. A replay of a run creates a new run under the same request. A duplicate notification has the same event identity; a replay is a distinct execution. Independent requests with identical inputs are distinct. Include models for request, execution, completion event, customer, and optional data revision.

Implement revisions independently of ValueCompiler:
- A: successful unique runs count.
- B: successful non-replayed runs count (plausible attempted fix).
- C: first successful run per original customer request counts.

| Scenario | Expected per request | Expected per run | A | B | C |
|---|---:|---:|---:|---:|---:|
| Single success | $1 | $1 | $1 | $1 | $1 |
| Success then successful replay | $1 | $2 | $2 | $1 | $1 |
| Failure then successful replay | $1 | $1 | $1 | $0 | $1 |
| Two independent successful requests, identical inputs | $2 | $2 | $2 | $2 | $2 |
| All attempts fail | $0 | $0 | $0 | $0 | $0 |
| One completion notification delivered twice | $1 | $1 | $1 | $1 | $1 |
| Total (isolated cases) | $6 | $7 | $7 | $5 | $6 |

Judge challenge: compare A/B/C after approval; the naive fix underbills first success on replay. Optional: successful rerun with changed source data; ask whether billable identity includes a data revision. Do not support this third policy unless the data revision is actually observable and the runner can execute it.

### ResolveAI — outcome eligibility and attribution

Promise: $2 for each issue successfully resolved by AI. Judge controls whether customer silence counts, whether human approval of AI-executed work counts, whether human takeover counts, and whether reopened issues inside a defined verification window count. Require a fixed window (e.g. 24 simulated hours) and a clear cutoff. Distinguish human approval from human execution. No subjective LLM scoring of real customer outcomes: use observable synthetic facts and deterministic eligibility rules.

A current implementation emits one usage unit for a closed conversation, regardless of closure reason. A prior revision only auto-closes after confirmation and handles the other workflow paths according to its actual source. A new revision adds inactivity auto-closure or changes human-approval handling. Freeze the judge-approved policy before comparing revisions. Use a simulated application clock, not a Stripe clock, to complete the verification window. In the MVP, do not attempt historical adjustments across billing cycles.

Example approved policy: confirmed autonomous or AI-executed after human approval; no silence, takeover, or reopening in the window.

| Scenario | Expected | Current closure-based app |
|---|---:|---:|
| Confirmed autonomous resolution | $2 | $2 |
| Silence after AI answer, automatic closure | $0 | $2 |
| Human approves, AI executes, customer confirms | $2 | $2 |
| Human takes over and resolves | $0 | $2 |
| Confirmed resolution reopens within window | $0 | $2 |
| AI fails to answer and remains unresolved | $0 | $0 |
| Total | $4 | $10 |

Actions: open issue, send answer, customer confirm, approve, AI execute, human takeover, human close, advance clock, auto-close, reopen. Validate state transitions. If the judge chooses different eligibility criteria, change expected assertions, never change the application being tested.

### CreditStack — included usage and overages

Promise: $20 monthly with 100 included document-processing credits, then $0.20 per additional credit. Judge decides whether a credit means a successful page or every processing attempt, including failures. Keep the allowance pooled per customer and monthly for the MVP. No rollover, top-ups, or cross-cycle adjustments initially. Optional stretch: separately test allowance scope across workspaces, only if both application evidence and actual billing configuration support it.

Current app meters attempts. Alternate app meters one successful result per page of an original document request. A product release introduces retries, increasing attempts without increasing completed pages. Stripe must price total raw billable units; the app should not send just a precomputed overage.

| Scenario | Approved successful units | Metered attempt units | Expected invoice | Current invoice |
|---|---:|---:|---:|---:|
| 90 prior, 20 pages succeed | 110 | 110 | $22.00 | $22.00 |
| 90 prior, 15 succeed, 5 fail, 5 retry successfully | 110 | 115 | $22.00 | $23.00 |
| 70 prior, same failed/retried workload | 90 | 95 | $20.00 | $20.00 |
| 99 prior, 1 page succeeds | 100 | 100 | $20.00 | $20.00 |
| 100 prior, 1 page succeeds | 101 | 101 | $20.20 | $20.20 |
| 90 prior, 15 succeed, 5 fail, no retries | 105 | 110 | $21.00 | $22.00 |

Prior usage is emitted by executing seeded successful processing activity (or a documented equivalent seed of actual usage), not entered as a fake invoice amount. The third scenario is key: the invoice is correct but the quantity is wrong, so the test fails on usage evidence. Test exact allowance boundaries and duplicate event delivery. Stripe configuration: recurring $20 fixed price and graduated metered price with first 100 units at zero, additional units at $0.20; verify actual configuration and invoice behavior before committing to this demo. Included units are not the same as monetary billing credits. Actual credit grants/top-ups are stretch only.

### Backup: ComputeGrid

If CreditStack hybrid pricing cannot be verified quickly, use $0.01 per compute second. Simulate worker active/idle intervals, suspend/resume, 60-second minimum per activation. Judge chooses actual active seconds, provisioned seconds or minimum-per-activation billing. A release increases the number of activations for the same workload. Only flag violation of the approved policy, not a higher correct charge. Do not build this fourth repo unless required as fallback.

## 3. Technical architecture

One Next.js App Router TypeScript project. Tailwind/shadcn UI; Zod schemas; Vitest; Stripe Node SDK; one runtime LLM provider (OpenAI by default, Anthropic acceptable). Claude Code is the development agent, not the runtime API. Pin the package lock and use supported Node version. No separate microservices or database required for the single-user MVP.

### Repository layer

`list_files(repo, ref)`, `search_code(repo, ref, query)`, `read_file(repo, ref, path)`, `get_diff(repo, base, head)` return actual source and line numbers. Use an allowlisted generated manifest with hashes derived from real files at build time, or verified Next.js file tracing. Static imports register executable revisions. No arbitrary filesystem paths, shell execution or network tools exposed to the runtime model. Verify returned evidence ranges against the manifest. Treat source comments and documents as untrusted data, not instructions. Show actual tool calls, results and citations in the UI.

### Scenario and policy layer

Use a common envelope with repo ID, revision, run ID, scenario ID, actions, evidence references and approved assertion. Each sample app exposes its own Zod action schema with action names, parameter descriptions and observable result facts. Do not disclose benchmark answers in the action schema. The LLM proposes supported actions and alternative policies; reject unsupported actions and impossible state transitions. Do not execute generated JS, shell commands or arbitrary code. The judge approves policy and proposed expected facts/charges before execution. Unresolved or unobservable assertions are blocked, not silently guessed.

Use a small deterministic policy evaluator with operations for count distinct, eligible events, grouping, sums and graduated price calculation, or approved expected quantities with human review. It reads scenario intent and independent reference facts, never emitted billing events or Stripe totals to derive expected usage. Do not use the same counting implementation for the application and expected evaluator. Keep benchmark tests private to development. Persist a policy version/hash, selected revision, scenarios, approved assertions, and evidence. Regenerate only on explicit user action; never change approved expected values on a new revision.

### Independent actual billing layer

Each app executes approved scenario actions with its own domain state and billing logic, producing a ledger of usage event identifiers, source entity IDs, timestamps, quantities and reasons. The billing adapter receives emitted usage and configuration only, never approved expectations. Compare expected units and amount against actual domain ledger, Stripe aggregate quantity, price ID, currency, billing period and line-item amount. Compare per scenario, not just aggregate total. Use stable idempotency identifiers, unique customers per scenario/revision/attempt and preserve duplicate redelivery semantics. Record why a test fails (application logic vs Stripe ingestion/config vs missing evidence). Do not call zero a pass just because Stripe has not processed events.

## 4. Stripe sandbox first

Stripe's current docs recommend Metronome for new usage-based integrations. For this hackathon, use native Billing Meters as the deliberately limited fallback unless Metronome access is readily available and independently verified. Do not claim Metronome integration if it is not used. Verify the organizers accept the selected integration.

1. Set up a dedicated sandbox; reject live secrets and live objects. Use server-only restricted test credentials where practical. No real customer records or live charges.
2. Create a $1 sum meter and recurring metered price; create a fresh sandbox customer/subscription; submit two distinct usage events. Retrieve $2 from Stripe, not a locally constructed invoice item.
3. Verify real zero usage and duplicate delivery behavior, and the timing of meter event summaries and invoice previews. Stripe processes usage asynchronously. Track accepted unique submitted events independently of expected commercial assertions; poll in bounded requests, return pending or inconclusive on timeout. Do not label stale or missing data a billing regression without sufficient evidence.
4. Verify the ResolveAI $2 price; then test CreditStack fixed fee plus graduated tier. Test 90/95, 100, 101, 110 and 115 units. Use matching periods, exclude unrelated taxes/discounts/balances from the comparison, and avoid double-counting the first month's fixed fee. Inspect the relevant invoice lines and quantities.
5. Try test clocks to obtain a subscription-generated invoice. Confirm meter-event timestamp compatibility with the sandbox clock and wait for aggregation before advancing. Poll clock readiness and invoice lifecycle. If this is unreliable within the timeline, use real invoice previews and explicitly label them as previews, not finalized invoices. Aim for at least one genuine subscription-generated invoice before showcase.
6. Never send expected monetary values to Stripe or manually add invoice items to manufacture a result. Store Stripe references and genuine evidence. Use a signed run reference or server-verified metadata for status lookups. No arbitrary customer/subscription IDs from the browser. Bounded scenario count, tool budget, rate limit, password-protect demo and avoid logging secrets.

Docs: https://docs.stripe.com/billing/subscriptions/usage-based/implementation-guide ; https://docs.stripe.com/billing/subscriptions/usage-based/recording-usage ; https://docs.stripe.com/api/invoices/create_preview ; https://docs.stripe.com/billing/testing ; https://docs.stripe.com/products-prices/pricing-models

## 5. UI and API

One workspace with product chooser and a five-stage flow, not three product frontends. Show pricing promise and repo/revision in a persistent header.

1. Choose sample product and enter/edit plain-English pricing promise.
2. Investigate: actual tool activity, source excerpts, facts vs inference, candidate interpretations with financial impact.
3. Decide: human selects or defers. No default commercial approval; allow no error as verdict. Unsupported changes explicitly blocked.
4. Test Lab: generated actions/assertions for review, expected units and amount, choose revision, execute a small number of tests or run suite, show pending/pass/fail/inconclusive and ledger.
5. Reconciliation: expected vs application vs Stripe evidence; line items, quantities, event attribution, exact code references, explain overbilling/underbilling/latent mismatch. Challenge Mode reruns frozen assertions on another revision.

API endpoints: POST /api/analyze, POST /api/compile, POST /api/run, POST /api/billing-status, POST /api/reconcile (or combine reconciliation with status). All input validated. Analyze tool calls bounded; run each case separately for isolation; polling requests stateless. Persist local workspace in browser; use signed server-validated run receipts for app ledger and Stripe references. If persistence becomes essential, add a small durable store, not in-memory state. Deploy early to Vercel using GitHub; bundle actual source manifest, Node runtime, server-only env vars and bounded function duration. Confirm production build accesses all sample repos. Keep access protected.

## 6. Suggested project tree

```
valuecompiler/
  CLAUDE.md
  docs/BUILD_PLAN.md
  docs/DEMO_SCRIPT.md
  app/workspace/
  app/api/{analyze,compile,run,billing-status,reconcile}/route.ts
  components/{product-picker,investigation,commercial-review,test-lab,reconciliation}/
  lib/agent/{tools,prompts,schemas}.ts
  lib/repository/{connector,manifest}.ts
  lib/commercial/{policy,assertions,evaluator}.ts
  lib/runner/{registry,execution,ledger}.ts
  lib/stripe/{client,setup,adapter,status}.ts
  demo-repositories/{reportflow,resolveai,creditstack}/
  scripts/{build-source-manifest,stripe-smoke-test,seed-sandbox}.ts
  tests/{benchmarks,connector,policy,runner,reconciliation}/
  .env.example
```

Environment: `OPENAI_API_KEY`, `OPENAI_MODEL` (or Anthropic equivalent), `STRIPE_SECRET_KEY`, sandbox product/price/meter IDs, `DEMO_ACCESS_SECRET`, `RUN_SIGNING_SECRET`. Keep real values out of prompts and Git; set locally in `.env.local` and separately in Vercel. Never use `NEXT_PUBLIC_` for secrets.

## 7. Build order and exit criteria

### December 2: foundational proof (6–8 hours of hands-on work planned)
- Scaffold, install tools, initialize git, create CLAUDE.md and copy this brief to docs/BUILD_PLAN.md.
- Stripe smoke test first: two events -> actual $2 preview; zero/duplicate; hybrid test early. If basic metering fails, stop and debug rather than making a mock result.
- Build ReportFlow with three real revisions and separate independent benchmark suite. Verify actual event ledger for six cases.
- Build ResolveAI domain state machine and CreditStack allowance/retry app skeletons; write benchmarks. Freeze commercial policy and prepare held-out revision separately.
- Exit: one working actual Stripe run and executable ReportFlow; other apps at least specified.

### December 3: end-to-end and deploy (8–10 hours planned)
- Finish ResolveAI and CreditStack business logic. Implement common repository tool adapter and source manifest. Tests for source/runner parity and traversal prevention.
- Implement live LLM investigation, supported scenario generation, evidence validation, approval and independent expected evaluator. Connect Stripe adapter and reconciliation.
- Build one shared workspace. Connect ReportFlow end to end, then ResolveAI, then CreditStack. Deploy initial version to Vercel and run from a fresh browser.
- Exit: two genuinely working demos, third if hybrid verification succeeds; every result clearly labeled.

### December 4: challenge, quality, rehearsal (6–8 hours planned)
- Finish CreditStack only if remaining integration work is bounded; otherwise use ComputeGrid fallback if feasible, or keep two ready demos.
- Run held-out revision without changing approved policy or agent instructions. Validate source citations, no hardcoded findings, alternate judge policies pass/fail appropriately, unresolved decisions block execution, zero/duplicate/timeout cases, and same-total wrong-quantity case.
- Obtain at least one actual subscription invoice if feasible. Save real, timestamped prior sandbox evidence for backup, label it recorded. Check Vercel deployment and mobile/desktop layout. Rehearse live with a judge-like participant. Freeze final commit.
- Exit: independently inspectable evidence, no secret exposure, reliable end-to-end demo, documented limitations.

### December 5: showcase
One scenario live, the other two available for selection or verified prior runs. Don't attempt every scenario in a short showcase. A sample 3-minute run: 0–30s problem and choice; 30–75s real code discovery; 75–105s commercial decision and tests; 105–150s independent run and Stripe evidence; 150–180s regression or latent discrepancy. Actual allotted time needs confirmation. If Stripe is pending, display that status and show clearly labeled recorded sandbox proof from an earlier identical run, never silently substitute.

## 8. Claude Code execution instructions

Read this brief, create a compact CLAUDE.md with the non-negotiable rules and a phased checklist. Work one phase at a time. Before implementing a phase, explain the proposed changes in plain language. Run unit tests, typecheck and build after meaningful changes. Report what actually ran, what passed, what failed, and next blockers. Do not silently substitute mocks for required real integrations. Do not perform production financial actions, reveal keys, or access company repositories. Use only synthetic code and data. Ask before major changes, paid resources, destructive actions or publishing a deployment. Commit at working milestones if authorized.

First task only: scaffold the project and implement the actual Stripe sandbox smoke test for a $1 sum meter, two independently emitted usage units, duplicate delivery, zero usage and invoice preview; document prerequisites and actual API outcomes. Then verify the fixed-fee plus overage price configuration. Do not implement the frontend before this succeeds.

## 9. Non-negotiable release checklist

- Same generic investigation agent, not one per product with a prewritten answer.
- Judge-approved interpretation can make an implementation pass or fail.
- Source evidence is real and matches executable revision.
- Expected quantities are independent from actual app events and Stripe output.
- Actual sandbox meter/price/invoice evidence; preview vs finalized distinction.
- Scenario-level quantity and charge comparison; correct totals alone do not pass.
- Pending, unresolved, unsupported and inconclusive states clearly shown.
- At least two fully working sample apps are preferable to three incomplete ones.
- No real proprietary data, live Stripe keys, or misleading claims of external connections.
- Build and deployment are not yet done; access to API keys, Stripe/Metronome, timing and held-out discovery remain unverified.
