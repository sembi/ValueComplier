/**
 * Limited proof: turn one investigation finding into an executable application scenario.
 * Generic for every registered app: the model sees the app's own action catalog and action JSON
 * schema. Actions are validated by the app schema and executed through the existing runner.
 * The model's proposed assertions stay separate (unapproved) from the actual execution result.
 */
import crypto from "node:crypto";
import { z } from "zod";
import { createRepositoryConnector } from "../repository/connector";
import { executeOnRevision } from "../runner/execution";
import { getRevision } from "../runner/registry";
import type { ExecutionTrace } from "../runner/types";
import { getRuntimeProvider } from "./llm";
import { budgetsFromEnv, runAgentLoop, type LoopEvent, type LoopResult } from "./loop";
import type { RunOptions } from "./investigate";
import { SCENARIO_SYSTEM_PROMPT } from "./prompts";
import { ScenarioProposal, type Finding } from "./schemas";

export interface ScenarioRun {
  kind: "scenario";
  runId: string;
  startedAt: string;
  repository: string;
  revision: string;
  finding: Pick<Finding, "title" | "category" | "scenario" | "interpretations">;
  result: LoopResult<ScenarioProposal>;
  /** Proposed by the model; NOT approved by a human; never used by the runner. */
  proposedAssertions: ScenarioProposal["proposedAssertions"] | null;
  /** Actual application behaviour from the runner (independent of the proposal's assertions). */
  execution: null | {
    status: ExecutionTrace["status"];
    rejection?: ExecutionTrace["rejection"];
    steps: number;
    usageUnits: number;
    usage: Array<{ usageKey: string; quantity: number; causedByStep: number; causedByAction: string; reason: string }>;
    events: Array<{ type: string; actor: string; step: number; attributes: Record<string, unknown> }>;
  };
}

export async function proposeAndExecuteScenario(
  input: { repository: string; revision: string; finding: Finding },
  options: RunOptions & { onEvent?: (e: LoopEvent) => void } = {},
): Promise<ScenarioRun> {
  const startedAt = new Date().toISOString();
  const revision = getRevision(input.repository, input.revision);
  const connector = createRepositoryConnector({ allowedRepositories: [input.repository] });
  const actionJsonSchema = z.toJSONSchema(revision.actionSchema, { unrepresentable: "any" });
  const { title, category, scenario, interpretations } = input.finding;

  const userMessage = `Repository: ${input.repository} at revision ${input.revision}.
Finding to reproduce:
${JSON.stringify({ title, category, scenario, interpretations: interpretations.map((i) => ({ label: i.label, description: i.description })) }, null, 2)}

Operations API catalog:
${JSON.stringify(revision.actionCatalog, null, 2)}

Each action must validate against this JSON schema:
${JSON.stringify(actionJsonSchema)}

Write the smallest action sequence (including any required setup such as creating the customer) that reproduces the finding's customer scenario. Then propose expected usage units for each interpretation. Call submit_scenario.`;

  const result = await runAgentLoop<ScenarioProposal>({
    provider: options.provider ?? getRuntimeProvider(),
    connector,
    system: SCENARIO_SYSTEM_PROMPT,
    userMessage,
    submitTool: { name: "submit_scenario", description: "Submit the executable scenario and proposed assertions.", schema: ScenarioProposal },
    validate: (p) => {
      const problems: string[] = [];
      p.actions.forEach((a, i) => {
        const r = revision.actionSchema.safeParse(a);
        if (!r.success) problems.push(`actions[${i}]: ${r.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; ")}`);
      });
      if (problems.length) return problems;
      const trace = executeOnRevision(revision, p.actions);
      if (trace.status !== "completed") problems.push(`the application rejected the scenario at step ${trace.rejection?.step}: ${trace.rejection?.reason}`);
      return problems;
    },
    budgets: { ...(options.budgets ?? budgetsFromEnv()), maxToolCalls: 15, maxTurns: 12 },
    onEvent: options.onEvent,
  });

  let execution: ScenarioRun["execution"] = null;
  if (result.submission) {
    const trace = executeOnRevision(revision, result.submission.actions);
    execution = {
      status: trace.status,
      ...(trace.rejection ? { rejection: trace.rejection } : {}),
      steps: trace.steps.length,
      usageUnits: trace.usage.reduce((a, u) => a + u.quantity, 0),
      usage: trace.usage.map((u) => ({ usageKey: u.usageKey, quantity: u.quantity, causedByStep: u.causedByStep, causedByAction: u.causedByAction, reason: u.reason })),
      events: trace.events.map((e) => ({ type: e.type, actor: e.actor, step: e.causedByStep, attributes: e.attributes })),
    };
  }

  return {
    kind: "scenario",
    runId: `scn_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`,
    startedAt,
    repository: input.repository,
    revision: input.revision,
    finding: { title, category, scenario, interpretations },
    result,
    proposedAssertions: result.submission?.proposedAssertions ?? null,
    execution,
  };
}
