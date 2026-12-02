/**
 * Verifies model availability and function-calling compatibility before selecting a runtime model.
 * Each candidate gets the same task: use read_repository_file (real connector) to find a constant,
 * then answer through a schema-validated submit tool. Records every result, pass or fail.
 * Usage: npm run llm:model-check [-- gpt-6.2-sol,gpt-5.5]
 */
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { createOpenAIProvider } from "../lib/agent/llm/openai";
import { LLMError } from "../lib/agent/llm/provider";
import { createRepositoryConnector, repositoryToolDefinitions } from "../lib/repository/connector";

const DEFAULT_CANDIDATES = ["gpt-6.2-sol", "gpt-6.2-astra", "gpt-6.1-sol", "gpt-6.1-terra", "gpt-6-sol", "gpt-5.5", "gpt-5.4", "gpt-5.2", "gpt-4.1"];
const Answer = z.object({ constant: z.string(), value: z.number(), path: z.string(), line: z.number().int() });

async function check(model: string) {
  const started = Date.now();
  const connector = createRepositoryConnector({ allowedRepositories: ["resolveai"] });
  const provider = createOpenAIProvider(model, process.env.OPENAI_API_KEY ?? "proxy-injected");
  const tools = [
    ...repositoryToolDefinitions().filter((t) => t.name === "read_repository_file"),
    {
      name: "submit_answer",
      description: "Submit the final answer.",
      parameters: z.toJSONSchema(Answer) as Record<string, unknown>,
    },
  ];
  const session = provider.createSession({
    system: "You answer questions about source code using only the provided tools. Always finish by calling submit_answer.",
    tools,
    maxOutputTokens: 4000,
    timeoutMs: 90_000,
    toolChoice: "required",
  });
  const usage = { input: 0, output: 0, reasoning: 0, total: 0 };
  const calls: string[] = [];
  let turn = await session.send({
    userText: 'In repository "resolveai" at revision "v1.2.0", file src/config.ts: what is the value of SMART_CLOSE_INACTIVITY_HOURS and on which line is it declared?',
  });
  let servedModel = turn.model;
  for (let i = 0; i < 5; i++) {
    usage.input += turn.usage.inputTokens;
    usage.output += turn.usage.outputTokens;
    usage.reasoning += turn.usage.reasoningTokens;
    usage.total += turn.usage.totalTokens;
    servedModel = turn.model;
    const submit = turn.toolCalls.find((c) => c.name === "submit_answer");
    if (submit) {
      calls.push("submit_answer");
      const parsed = Answer.safeParse(JSON.parse(submit.arguments));
      const lines = connector.fileLines("resolveai", "v1.2.0", "src/config.ts") ?? [];
      const declLine = lines.findIndex((l) => l.includes("export const SMART_CLOSE_INACTIVITY_HOURS")) + 1;
      const correct = parsed.success && parsed.data.value === 24 && parsed.data.line === declLine;
      return { model, servedModel, ok: correct, toolCalls: calls, answer: submit.arguments, expectedLine: declLine, usage, ms: Date.now() - started };
    }
    if (turn.toolCalls.length === 0) return { model, servedModel, ok: false, reason: `no tool call (status ${turn.status})`, text: turn.text.slice(0, 200), toolCalls: calls, usage, ms: Date.now() - started };
    const outputs = turn.toolCalls.map((c) => {
      calls.push(c.name);
      let args: unknown;
      try {
        args = JSON.parse(c.arguments);
      } catch {
        return { callId: c.callId, output: JSON.stringify({ ok: false, error: "invalid JSON arguments" }) };
      }
      return { callId: c.callId, output: JSON.stringify(connector.call(c.name, args)) };
    });
    turn = await session.send({ toolOutputs: outputs });
  }
  return { model, servedModel, ok: false, reason: "did not submit within 5 turns", toolCalls: calls, usage, ms: Date.now() - started };
}

async function main() {
  const candidates = process.argv[2]?.split(",") ?? DEFAULT_CANDIDATES;
  const results = [];
  for (const model of candidates) {
    try {
      const r = await check(model);
      results.push(r);
      console.log(`${r.ok ? "PASS" : "FAIL"} ${model} (served ${r.servedModel}) ${r.ms}ms tokens=${r.usage.total} calls=${r.toolCalls.join(",")} ${"reason" in r ? r.reason : ""} ${"answer" in r ? r.answer : ""}`);
    } catch (e) {
      const err = e instanceof LLMError ? { kind: e.kind, status: e.status, message: e.message } : { message: String(e) };
      results.push({ model, ok: false, error: err });
      console.log(`FAIL ${model} ${JSON.stringify(err)}`);
    }
  }
  const selected = results.find((r) => r.ok)?.model ?? null;
  const dir = path.join(process.cwd(), "evidence", "investigations");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `model-check-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(file, JSON.stringify({ checkedAt: new Date().toISOString(), candidates, selected, results }, null, 2) + "\n");
  console.log(`selected: ${selected}\nevidence: ${file}`);
  if (!selected) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
