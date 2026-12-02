/**
 * SIMULATED GitHub MCP connector — read-only.
 *
 * Real source, real tool execution: every result comes from the generated source bundle, which is
 * byte-identical to the files the application runner executes (verified by tests/connector).
 * There is no GitHub OAuth and no external MCP server. Only registered sample repositories under
 * demo-repositories/<repo>/revisions/<ref>/ are reachable; the connector never touches the
 * filesystem, environment, network or any ValueCompiler file.
 */
import { z } from "zod";
import manifestJson from "./manifest.generated.json";
import bundleJson from "./source-bundle.generated.json";
import type { ManifestRevision, SourceManifest } from "./manifest";
import type { SourceBundle } from "./bundle";
import { unifiedHunks, type DiffHunk } from "./diff";

const MANIFEST = manifestJson as SourceManifest;
const BUNDLE = bundleJson as SourceBundle;

export const MAX_READ_LINES = 400;
export const MAX_SEARCH_RESULTS = 100;

export type ToolErrorCode = "invalid_arguments" | "forbidden" | "not_found";
export interface ToolError {
  ok: false;
  error: { code: ToolErrorCode; message: string };
}
export type ToolResult<T> = ({ ok: true } & T) | ToolError;

const fail = (code: ToolErrorCode, message: string): ToolError => ({ ok: false, error: { code, message } });

// ---------- argument schemas ----------
const Repo = z.string().min(1).max(64).describe("Repository id, e.g. as given in the task");
const Rev = z.string().min(1).max(64).describe("Revision ref, e.g. v1.0.0");
const RepoPath = z.string().min(1).max(300).describe("File path relative to the repository root, e.g. src/index.ts");

export const ListFilesArgs = z.object({
  repository: Repo,
  revision: Rev,
  path_prefix: z.string().max(300).optional().describe("Only list files under this directory, e.g. src/billing/"),
});
export const ReadFileArgs = z.object({
  repository: Repo,
  revision: Rev,
  path: RepoPath,
  start_line: z.number().int().min(1).optional().describe("First line to return (1-based)"),
  end_line: z.number().int().min(1).optional().describe(`Last line to return; at most ${MAX_READ_LINES} lines per call`),
});
export const SearchCodeArgs = z.object({
  repository: Repo,
  revision: Rev,
  query: z
    .string()
    .min(1)
    .max(200)
    .describe("Case-insensitive literal text. Separate alternatives with ' | ' to match any of them."),
  path_prefix: z.string().max(300).optional(),
  max_results: z.number().int().min(1).max(MAX_SEARCH_RESULTS).optional(),
});
export const DiffArgs = z.object({
  repository: Repo,
  base: Rev.describe("Base revision ref"),
  head: Rev.describe("Head revision ref"),
  path: RepoPath.optional().describe("Limit the diff to one file"),
});

export const TOOL_SCHEMAS = {
  list_repository_files: ListFilesArgs,
  read_repository_file: ReadFileArgs,
  search_repository_code: SearchCodeArgs,
  get_repository_diff: DiffArgs,
} as const;
export type RepositoryToolName = keyof typeof TOOL_SCHEMAS;

export const TOOL_DESCRIPTIONS: Record<RepositoryToolName, string> = {
  list_repository_files: "List files in a repository revision with sha256 hashes and line counts, plus the revision's commit metadata.",
  read_repository_file: `Read a file (or a line range) from a repository revision. Lines are returned with their 1-based line numbers. Max ${MAX_READ_LINES} lines per call.`,
  search_repository_code: "Search a repository revision for literal text (case-insensitive). Returns file paths, line numbers and surrounding lines.",
  get_repository_diff: "Show the source differences between two revisions of a repository: changed files with unified hunks and line numbers.",
};

// ---------- path safety ----------
/** Returns a normalized repository-relative path, or an error message. Never resolves against a filesystem. */
export function checkRepositoryPath(raw: string): { path: string } | { error: string } {
  if (raw.includes("\0")) return { error: "path contains a NUL byte" };
  if (raw.includes("\\")) return { error: "backslashes are not allowed in paths" };
  if (/%[0-9a-f]{2}/i.test(raw)) return { error: "encoded characters are not allowed in paths" };
  if (/^[a-z]+:/i.test(raw)) return { error: "URLs and drive paths are not allowed" };
  if (raw.startsWith("/") || raw.startsWith("~")) return { error: "absolute paths are not allowed" };
  const segments = raw.replace(/\/+$/, "").split("/");
  for (const s of segments) {
    if (s === "" ) return { error: "empty path segment" };
    if (s === "." || s === "..") return { error: "relative path segments are not allowed" };
    if (s.startsWith(".")) return { error: "hidden files are not available" };
  }
  return { path: segments.join("/") };
}

function checkPrefix(raw: string | undefined): { prefix: string } | { error: string } {
  if (raw === undefined || raw === "" || raw === "/") return { prefix: "" };
  const r = checkRepositoryPath(raw);
  if ("error" in r) return r;
  return { prefix: r.path + "/" };
}

// ---------- connector ----------
export interface ConnectorOptions {
  /** Repository ids this session may access. */
  allowedRepositories: readonly string[];
}

export interface RepositoryConnector {
  listRepositories(): Array<{ id: string; name: string; description: string; revisions: string[] }>;
  call(tool: string, args: unknown): ToolResult<Record<string, unknown>>;
  /** Exact content of a file, for citation validation. */
  fileLines(repository: string, revision: string, path: string): string[] | undefined;
}

export function createRepositoryConnector(options: ConnectorOptions): RepositoryConnector {
  const allowed = new Set(options.allowedRepositories);

  const revisionOf = (repository: string, revision: string): ToolResult<{ rev: ManifestRevision; files: Record<string, string> }> => {
    if (!allowed.has(repository)) return fail("forbidden", `repository "${repository}" is not available in this session`);
    const repo = MANIFEST.repositories.find((r) => r.id === repository);
    if (!repo) return fail("not_found", `repository "${repository}" not found`);
    const rev = repo.revisions.find((r) => r.ref === revision);
    if (!rev) return fail("not_found", `revision "${revision}" not found in ${repository}; available: ${repo.revisions.map((r) => r.ref).join(", ")}`);
    const files = BUNDLE.contents[repository]?.[revision];
    if (!files) return fail("not_found", `revision "${revision}" has no source`);
    return { ok: true, rev, files };
  };

  const lines = (text: string) => {
    const ls = text.split("\n");
    if (ls[ls.length - 1] === "") ls.pop();
    return ls;
  };

  const handlers: { [K in RepositoryToolName]: (a: z.infer<(typeof TOOL_SCHEMAS)[K]>) => ToolResult<Record<string, unknown>> } = {
    list_repository_files(a) {
      const r = revisionOf(a.repository, a.revision);
      if (!r.ok) return r;
      const p = checkPrefix(a.path_prefix);
      if ("error" in p) return fail("invalid_arguments", p.error);
      const files = r.rev.files.filter((f) => f.path.startsWith(p.prefix));
      return {
        ok: true,
        repository: a.repository,
        revision: { ref: r.rev.ref, commit: r.rev.commit, parent: r.rev.parent, author: r.rev.author, date: r.rev.date, message: r.rev.message },
        files: files.map((f) => ({ path: f.path, sha256: f.sha256, lines: f.lines, bytes: f.bytes })),
      };
    },

    read_repository_file(a) {
      const r = revisionOf(a.repository, a.revision);
      if (!r.ok) return r;
      const p = checkRepositoryPath(a.path);
      if ("error" in p) return fail("invalid_arguments", p.error);
      const content = r.files[p.path];
      const meta = r.rev.files.find((f) => f.path === p.path);
      if (content === undefined || !meta) return fail("not_found", `file "${p.path}" not found at ${a.repository}@${a.revision}`);
      const all = lines(content);
      const start = a.start_line ?? 1;
      if (all.length > 0 && start > all.length) return fail("invalid_arguments", `start_line ${start} is beyond the end of the file (${all.length} lines)`);
      const end = Math.min(a.end_line ?? all.length, all.length, start + MAX_READ_LINES - 1);
      if (end < start && all.length > 0) return fail("invalid_arguments", "end_line must be >= start_line");
      const numbered = all.slice(start - 1, end).map((l, i) => `${String(start + i).padStart(4)}| ${l}`);
      return {
        ok: true,
        repository: a.repository,
        revision: a.revision,
        path: p.path,
        sha256: meta.sha256,
        totalLines: all.length,
        startLine: all.length ? start : 0,
        endLine: all.length ? end : 0,
        truncated: end < (a.end_line ?? all.length) && end < all.length,
        content: numbered.join("\n"),
      };
    },

    search_repository_code(a) {
      const r = revisionOf(a.repository, a.revision);
      if (!r.ok) return r;
      const p = checkPrefix(a.path_prefix);
      if ("error" in p) return fail("invalid_arguments", p.error);
      const terms = a.query
        .split(" | ")
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean);
      if (terms.length === 0) return fail("invalid_arguments", "empty query");
      const max = a.max_results ?? 30;
      const matches: Array<{ path: string; line: number; text: string; context: string }> = [];
      let total = 0;
      for (const f of r.rev.files) {
        if (!f.path.startsWith(p.prefix)) continue;
        const ls = lines(r.files[f.path] ?? "");
        ls.forEach((l, i) => {
          const low = l.toLowerCase();
          if (!terms.some((t) => low.includes(t))) return;
          total++;
          if (matches.length >= max) return;
          const from = Math.max(0, i - 2);
          const to = Math.min(ls.length, i + 3);
          matches.push({
            path: f.path,
            line: i + 1,
            text: l,
            context: ls.slice(from, to).map((x, k) => `${String(from + k + 1).padStart(4)}| ${x}`).join("\n"),
          });
        });
      }
      return { ok: true, repository: a.repository, revision: a.revision, query: a.query, totalMatches: total, truncated: total > matches.length, matches };
    },

    get_repository_diff(a) {
      const base = revisionOf(a.repository, a.base);
      if (!base.ok) return base;
      const head = revisionOf(a.repository, a.head);
      if (!head.ok) return head;
      let only: string | undefined;
      if (a.path !== undefined) {
        const p = checkRepositoryPath(a.path);
        if ("error" in p) return fail("invalid_arguments", p.error);
        only = p.path;
      }
      const baseMeta = new Map(base.rev.files.map((f) => [f.path, f.sha256]));
      const headMeta = new Map(head.rev.files.map((f) => [f.path, f.sha256]));
      const paths = [...new Set([...baseMeta.keys(), ...headMeta.keys()])].filter((x) => !only || x === only).sort();
      const files: Array<{ path: string; status: "added" | "removed" | "modified"; baseSha256: string | null; headSha256: string | null; hunks: DiffHunk[]; patch: string }> = [];
      for (const path of paths) {
        const bs = baseMeta.get(path) ?? null;
        const hs = headMeta.get(path) ?? null;
        if (bs === hs) continue;
        const status = bs === null ? "added" : hs === null ? "removed" : "modified";
        const hunks = unifiedHunks(base.files[path] ?? "", head.files[path] ?? "");
        const patch = hunks.map((h) => [`@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`, ...h.lines].join("\n")).join("\n");
        files.push({ path, status, baseSha256: bs, headSha256: hs, hunks, patch });
      }
      return {
        ok: true,
        repository: a.repository,
        base: { ref: base.rev.ref, commit: base.rev.commit, message: base.rev.message },
        head: { ref: head.rev.ref, commit: head.rev.commit, parent: head.rev.parent, message: head.rev.message, date: head.rev.date },
        changedFiles: files.length,
        files,
      };
    },
  };

  return {
    listRepositories() {
      return MANIFEST.repositories
        .filter((r) => allowed.has(r.id))
        .map((r) => ({ id: r.id, name: r.name, description: r.description, revisions: r.revisions.map((v) => v.ref) }));
    },

    call(tool, args) {
      if (!Object.prototype.hasOwnProperty.call(TOOL_SCHEMAS, tool)) return fail("not_found", `unknown tool "${tool}"`);
      const name = tool as RepositoryToolName;
      const parsed = TOOL_SCHEMAS[name].safeParse(args);
      if (!parsed.success) return fail("invalid_arguments", parsed.error.issues.map((i) => `${i.path.join(".") || "arguments"}: ${i.message}`).join("; "));
      return (handlers[name] as (a: unknown) => ToolResult<Record<string, unknown>>)(parsed.data);
    },

    fileLines(repository, revision, path) {
      if (!allowed.has(repository)) return undefined;
      const content = BUNDLE.contents[repository]?.[revision]?.[path];
      return content === undefined ? undefined : lines(content);
    },
  };
}

/** JSON-schema tool definitions for an LLM (generated from the Zod argument schemas). */
export function repositoryToolDefinitions(): Array<{ name: RepositoryToolName; description: string; parameters: Record<string, unknown> }> {
  return (Object.keys(TOOL_SCHEMAS) as RepositoryToolName[]).map((name) => {
    const schema = z.toJSONSchema(TOOL_SCHEMAS[name]) as Record<string, unknown>;
    delete schema.$schema;
    return { name, description: TOOL_DESCRIPTIONS[name], parameters: schema };
  });
}
