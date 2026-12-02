# AI investigation — simulated GitHub MCP connector and runtime LLM agent

Status: Phase 3 + limited Phase 4 proof of concept. No CreditStack, no commercial compiler, no UI.

## What is real and what is simulated
| Part | Status |
|---|---|
| Repository connector | **Simulated GitHub MCP**: no GitHub OAuth, no external MCP server. The tools run for real over the exact source files the application runner executes. |
| Source code | Real, executable sample applications (`demo-repositories/`), byte-identical to the connector's bundle (tested). |
| Tool calls | Real: the LLM chooses the calls, and the connector runs them against the bundle. |
| Runtime LLM | Real OpenAI API calls (Responses API, function tools). No canned or fallback output. |
| Scenario execution | Real: AI-proposed actions are validated by the app's own schema and executed by the existing runner. |

Claude Code is the development agent only; it is not part of ValueCompiler's runtime.

## Architecture
```
pricing promise + product description + repo/revision
        │
        ▼
lib/agent/investigate.ts ──► lib/agent/loop.ts (tool loop, budgets, repair rounds)
        │                         │  tools: list/read/search/diff  + submit_investigation
        │                         ▼
        │              lib/repository/connector.ts  ── reads only ──► source-bundle.generated.json
        │                                                             (built from manifest.generated.json)
        ▼
Zod validation (lib/agent/schemas.ts) + citation validation (lib/agent/citations.ts)
        ▼
evidence/investigations/<runId>.json   (raw run: tool calls, findings, tokens, failures)
```
- **Connector** (`lib/repository/connector.ts`): `list_repository_files`, `read_repository_file` (numbered lines, ≤ 400 per call), `search_repository_code` (literal, case-insensitive, `a | b` alternatives, ±2 lines of context), `get_repository_diff` (LCS unified hunks with old/new line numbers, sha256 per side). Every result carries real paths, line numbers and hashes.
- **Restriction by construction**: the connector imports a generated JSON bundle containing only `demo-repositories/<repo>/revisions/<ref>/` files (`.ts/.md/.json`, no dotfiles). It has no filesystem, environment or network access. Sessions are scoped to allowed repositories. Path checks reject `..`, absolute paths, backslashes, NUL, URL-encoding, URLs and hidden files. Benchmarks, evaluators, evidence, prompts, docs and `.env` are not in the bundle at all.
- **Production build**: `app/api/repository-tools/route.ts` exposes the same tools behind `DEMO_ACCESS_SECRET` (404 when unset, 401 when wrong). Verified with `next build && next start`: reads, diffs, traversal (400) and benchmark paths (404).
- **Agent** (`lib/agent/`): one product-agnostic system prompt per task (`prompts.ts`, tested to contain no product names, versions, prices or benchmark terms) plus the general risk taxonomy:
  - billable entity identity
  - successful completion
  - attribution
  - retries & replays
  - duplicate delivery
  - lifecycle transitions
  - reversals
  - entitlements
  - aggregation
  - missing instrumentation

  The agent's inputs are only: the pricing promise, a short product description (the repository's one-line description), the repository and the revision.
- **Structured output** (`schemas.ts`): findings with category, behaviour, ≥1 source reference (path, line range, verbatim excerpt), `direct_code | inference`, reproducible scenario, ≥2 interpretations with financial implications, owner question, and instrumentation readiness and missing evidence. A per-category assessment is also returned. An explicit "no ambiguity found" path requires a rationale. There is no "recommended interpretation" field.
- **Citation validation** (`citations.ts`): path exists at the cited revision, the line range is inside the file (≤ 120 lines), and the excerpt matches those lines after whitespace normalisation (line-number prefixes and `...` elisions tolerated). Invalid citations are sent back for repair. Any that survive the repair budget are kept as `residualProblems` and counted as failures, never silently accepted.
- **Revision comparison** (`compareRevisions`): inputs are the promise, the approved policy (plain text) and base/head. The submission is rejected unless the agent actually called `get_repository_diff` for that pair. The verdict is one of `violates_approved_policy | increases_charges_consistent_with_policy | no_commercial_impact | undetermined`.
- **Scenario proof** (`scenario.ts`): finding + the app's own action catalog + action JSON schema (`z.toJSONSchema(revision.actionSchema)`, generic for every registered app). Actions are validated by the app schema and must execute through `executeOnRevision`; schema errors or app rejections are repair feedback. Model-proposed assertions are stored separately as unapproved and are never used by the runner.
- **Budgets** (env-overridable, `lib/agent/loop.ts`):
  - 40 repository tool calls (over budget → "submit now" error)
  - 25 model turns
  - 400k total tokens
  - 16k output tokens per turn
  - 180 s per request
  - 15 min per run
  - 2 repair rounds

  Every run ends with an explicit status: `completed | budget_exhausted | invalid_output | provider_error | timeout`.
