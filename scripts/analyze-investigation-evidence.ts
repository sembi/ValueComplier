/**
 * Runtime efficiency review from EXISTING investigation evidence only (no API calls).
 * Reports latency, token mix, turns, tool calls, files read and repeated reads per run.
 * Usage: npm run analyze:investigations [-- --mode quick|full]
 */
import fs from "node:fs";
import path from "node:path";

const dir = path.join(process.cwd(), "evidence", "investigations");
type Call = { turn: number; name: string; arguments: unknown; ok: boolean; summary: string };
type Run = {
  kind: string;
  mode?: string;
  runId: string;
  input: { repository: string; revision?: string; base?: string; head?: string };
  result: { status: string; turns: number; durationMs: number; toolCalls: Call[]; usage: { inputTokens: number; outputTokens: number; reasoningTokens: number; totalTokens: number } };
};

const runs: Run[] = fs
  .readdirSync(dir)
  .filter((f) => /^(inv|cmp|cm2)_.*\.json$/.test(f))
  .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")));

const modeFilter = (() => {
  const i = process.argv.indexOf("--mode");
  return i >= 0 ? process.argv[i + 1] : undefined;
})();

const rows = runs
  .filter((r) => !modeFilter || (r.mode ?? "full") === modeFilter)
  .map((r) => {
    const calls = r.result.toolCalls.filter((c) => c.name !== "submit_investigation" && c.name !== "submit_comparison");
    const reads = calls.filter((c) => c.name === "read_repository_file" && c.ok);
    const lineCount = new Map<string, number>(); // path -> lines returned in total
    const seen = new Map<string, Set<number>>(); // path -> distinct lines returned
    let reReadLines = 0;
    let fullDuplicateReads = 0;
    const readKeys = new Set<string>();
    for (const c of reads) {
      const m = /^(\S+) lines (\d+)-(\d+) of (\d+)/.exec(c.summary);
      if (!m) continue;
      const [, p, a, b] = m;
      const key = `${p}:${a}-${b}`;
      if (readKeys.has(key)) fullDuplicateReads++;
      readKeys.add(key);
      const s = seen.get(p) ?? new Set<number>();
      for (let i = Number(a); i <= Number(b); i++) {
        if (s.has(i)) reReadLines++;
        s.add(i);
      }
      seen.set(p, s);
      lineCount.set(p, (lineCount.get(p) ?? 0) + Number(b) - Number(a) + 1);
    }
    const linesReturned = [...lineCount.values()].reduce((x, y) => x + y, 0);
    const u = r.result.usage;
    return {
      run: r.runId,
      kind: r.kind,
      mode: r.mode ?? "full",
      target: r.input.revision ? `${r.input.repository}@${r.input.revision}` : `${r.input.repository} ${r.input.base}→${r.input.head}`,
      status: r.result.status,
      seconds: Math.round(r.result.durationMs / 1000),
      turns: r.result.turns,
      toolCalls: calls.length,
      reads: reads.length,
      searches: calls.filter((c) => c.name === "search_repository_code").length,
      lists: calls.filter((c) => c.name === "list_repository_files").length,
      diffs: calls.filter((c) => c.name === "get_repository_diff").length,
      distinctFiles: seen.size,
      linesReturned,
      reReadLines,
      fullDuplicateReads,
      inputTokens: u.inputTokens,
      outputTokens: u.outputTokens,
      reasoningTokens: u.reasoningTokens,
      totalTokens: u.totalTokens,
      inputShare: u.totalTokens ? Math.round((u.inputTokens / u.totalTokens) * 100) : 0,
      inputPerTurn: r.result.turns ? Math.round(u.inputTokens / r.result.turns) : 0,
    };
  });

const groups = new Map<string, typeof rows>();
for (const r of rows) {
  const k = `${r.kind}/${r.mode}`;
  groups.set(k, [...(groups.get(k) ?? []), r]);
}
const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);

console.log("run".padEnd(22), "target".padEnd(30), "s".padStart(4), "turns", "tools", "reads", "files", "lines", "re-read", "dupRd", "input", "output", "reason", "in%");
for (const r of rows)
  console.log(
    r.run.padEnd(22),
    r.target.padEnd(30),
    String(r.seconds).padStart(4),
    String(r.turns).padStart(5),
    String(r.toolCalls).padStart(5),
    String(r.reads).padStart(5),
    String(r.distinctFiles).padStart(5),
    String(r.linesReturned).padStart(5),
    String(r.reReadLines).padStart(7),
    String(r.fullDuplicateReads).padStart(5),
    String(r.inputTokens).padStart(6),
    String(r.outputTokens).padStart(6),
    String(r.reasoningTokens).padStart(6),
    String(r.inputShare).padStart(3),
  );
console.log("\nAverages by kind/mode:");
for (const [k, g] of groups)
  console.log(
    `  ${k.padEnd(24)} n=${g.length} seconds=${avg(g.map((r) => r.seconds))} turns=${avg(g.map((r) => r.turns))} tools=${avg(g.map((r) => r.toolCalls))} files=${avg(g.map((r) => r.distinctFiles))} re-read lines=${avg(g.map((r) => r.reReadLines))} tokens=${avg(g.map((r) => r.totalTokens))} (input ${avg(g.map((r) => r.inputShare))}%, reasoning ${avg(g.map((r) => r.reasoningTokens))})`,
  );

const out = path.join(dir, `efficiency-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
if (process.argv.includes("--write")) {
  fs.writeFileSync(out, JSON.stringify({ generatedAt: new Date().toISOString(), rows }, null, 2) + "\n");
  console.log(`written: ${out}`);
}
