/**
 * AI-generated commercial acceptance tests. The model receives the approved policy, the findings
 * and the application's own action catalog + JSON schema (never benchmark fixtures or answers).
 * Actions are validated by the app schema and dry-run through the real application; generated
 * content is JSON actions only — no code is executed. No expected values are produced here.
 */
import { z } from "zod";
import { createRepositoryConnector } from "../repository/connector";
import { executeOnRevision } from "../runner/execution";
import { getRevision } from "../runner/registry";
import { getRuntimeProvider } from "../agent/llm";
import type { LLMProvider } from "../agent/llm/provider";
import { budgetsFromEnv, runAgentLoop, type LoopEvent, type LoopResult } from "../agent/loop";
import type { Finding } from "../agent/schemas";
import { describePolicy } from "./compile";
import type { CommercialPolicy } from "./policy";
import { TEST_GENERATOR_SYSTEM_PROMPT } from "./prompts";
import type { AcceptanceScenario } from "./run";

const Purpose = z.enum(["normal", "ambiguous", "failure_recovery", "boundary", "duplicate_delivery", "distinguishing"]);
export const TestSuiteProposal = z.object({
  scenarios: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z][a-z0-9_]{2,40}$/),
        title: z.string().min(1).max(140),
        plainEnglish: z.string().min(1).max(800),
        purpose: Purpose,
        relatedFinding: z.number().int().min(1).optional(),
        addressesRequest: z.number().int().min(1).optional(),
        actions: z.array(z.record(z.string(), z.unknown())).min(1).max(60),
      }),
    )
    .min(4)
    .max(10),
});
export type TestSuiteProposal = z.infer<typeof TestSuiteProposal>;

export interface TestGenRun {
  kind: "test_generation";
  startedAt: string;
  repository: string;
  revision: string;
  policy: { policyId: string; version: number; hash?: string };
  requests: string[];
  result: LoopResult<TestSuiteProposal>;
  scenarios: AcceptanceScenario[];
}

export async function generateAcceptanceTests(
  input: { policy: CommercialPolicy; findings: Finding[]; revision: string; requests?: string[] },
  options: { provider?: LLMProvider; onEvent?: (e: LoopEvent) => void } = {},
): Promise<TestGenRun> {
  const startedAt = new Date().toISOString();
  const { policy, findings, revision } = input;
  const requests = input.requests ?? [];
  const rev = getRevision(policy.repository, revision);
  const schema = z.toJSONSchema(rev.actionSchema, { unrepresentable: "any" });

  const userMessage = `Approved policy:
${describePolicy(policy).join("\n")}

Findings:
${findings.map((f, i) => `${i + 1}. [${f.category}] ${f.title} — scenario: ${f.scenario.description}`).join("\n")}

Application: ${policy.repository} @ ${revision}
Action catalog:
${JSON.stringify(rev.actionCatalog, null, 1)}

Action JSON schema (every action must validate):
${JSON.stringify(schema)}

Scenario requests from the commercial owner:
${requests.length ? requests.map((r, i) => `${i + 1}. ${r}`).join("\n") : "(none)"}

Write 6 to 10 scenarios. Call submit_test_suite.`;

  const result = await runAgentLoop<TestSuiteProposal>({
    provider: options.provider ?? getRuntimeProvider(),
    connector: createRepositoryConnector({ allowedRepositories: [policy.repository] }),
    repositoryTools: false,
    system: TEST_GENERATOR_SYSTEM_PROMPT,
    userMessage,
    submitTool: { name: "submit_test_suite", description: "Submit the acceptance test suite.", schema: TestSuiteProposal },
    validate: (suite) => {
      const problems: string[] = [];
      const ids = new Set<string>();
      for (const s of suite.scenarios) {
        if (ids.has(s.id)) problems.push(`duplicate scenario id ${s.id}`);
        ids.add(s.id);
        const bad = s.actions.map((a, i) => ({ i, r: rev.actionSchema.safeParse(a) })).filter((x) => !x.r.success);
        if (bad.length) {
          problems.push(...bad.map((b) => `${s.id} action ${b.i}: ${(b.r as { error: { issues: Array<{ path: PropertyKey[]; message: string }> } }).error.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; ")}`));
          continue;
        }
        const t = executeOnRevision(rev, s.actions);
        if (t.status !== "completed") problems.push(`${s.id}: the application rejected step ${t.rejection?.step}: ${t.rejection?.reason}`);
        if (s.relatedFinding && s.relatedFinding > findings.length) problems.push(`${s.id}: relatedFinding ${s.relatedFinding} does not exist`);
      }
      requests.forEach((_, i) => {
        if (!suite.scenarios.some((s) => s.addressesRequest === i + 1)) problems.push(`no scenario addresses request ${i + 1}`);
      });
      return problems;
    },
    budgets: { ...budgetsFromEnv(), maxTurns: 8, maxToolCalls: 0, maxRepairRounds: 3 },
    onEvent: options.onEvent,
  });

  const scenarios: AcceptanceScenario[] =
    result.submission && result.residualProblems.length === 0
      ? result.submission.scenarios.map((s) => ({
          id: s.id,
          title: s.title,
          plainEnglish: s.plainEnglish,
          purpose: s.purpose,
          origin: "ai_generated" as const,
          ...(s.relatedFinding ? { relatedFinding: s.relatedFinding } : {}),
          actions: s.actions,
        }))
      : [];
  return { kind: "test_generation", startedAt, repository: policy.repository, revision, policy: { policyId: policy.policyId, version: policy.version, hash: policy.hash }, requests, result, scenarios };
}
