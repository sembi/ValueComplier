import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { createRepositoryConnector, checkRepositoryPath, repositoryToolDefinitions } from "@/lib/repository/connector";
import { buildManifest } from "@/lib/repository/manifest";
import { buildSourceBundle, BUNDLE_PATH } from "@/lib/repository/bundle";

const ROOT = process.cwd();
const manifest = buildManifest(ROOT);
const REPOS = manifest.repositories.map((r) => r.id);
const all = createRepositoryConnector({ allowedRepositories: REPOS });
type Ok = Record<string, any>;
const ok = (r: unknown): Ok => {
  expect((r as { ok: boolean }).ok, JSON.stringify(r)).toBe(true);
  return r as Ok;
};

describe("source bundle", () => {
  it("committed bundle equals the files on disk (exactly the executed source)", () => {
    expect(JSON.parse(fs.readFileSync(path.join(ROOT, BUNDLE_PATH), "utf8"))).toEqual(buildSourceBundle(manifest, ROOT));
  });
  it("contains only manifest files of registered revisions", () => {
    const bundle = JSON.parse(fs.readFileSync(path.join(ROOT, BUNDLE_PATH), "utf8"));
    for (const repo of manifest.repositories)
      for (const rev of repo.revisions) expect(Object.keys(bundle.contents[repo.id][rev.ref]).sort()).toEqual(rev.files.map((f) => f.path).sort());
    expect(Object.keys(bundle.contents).sort()).toEqual([...REPOS].sort());
  });
});

describe("tools work for every registered repository and revision", () => {
  for (const repo of manifest.repositories)
    for (const rev of repo.revisions)
      it(`${repo.id}@${rev.ref}`, () => {
        const list = ok(all.call("list_repository_files", { repository: repo.id, revision: rev.ref }));
        expect(list.files.map((f: Ok) => f.path)).toEqual(rev.files.map((f) => f.path));
        expect(list.revision.message).toBe(rev.message);
        for (const f of rev.files) {
          const disk = fs.readFileSync(path.join(ROOT, rev.sourceRoot, f.path), "utf8");
          const read = ok(all.call("read_repository_file", { repository: repo.id, revision: rev.ref, path: f.path }));
          expect(read.sha256).toBe(crypto.createHash("sha256").update(disk).digest("hex"));
          const diskLines = disk.split("\n");
          if (diskLines.at(-1) === "") diskLines.pop();
          expect(read.totalLines).toBe(diskLines.length);
          const lines = (read.content as string).split("\n");
          lines.forEach((l, i) => expect(l).toBe(`${String(i + 1).padStart(4)}| ${diskLines[i]}`));
        }
      });
});

describe("read ranges and search", () => {
  it("returns exact line ranges", () => {
    const r = ok(all.call("read_repository_file", { repository: "resolveai", revision: "v1.2.0", path: "src/config.ts", start_line: 10, end_line: 12 }));
    expect(r.startLine).toBe(10);
    expect(r.endLine).toBe(12);
    expect(r.content).toContain("  12| export const SMART_CLOSE_INACTIVITY_HOURS = 24;");
  });
  it("search returns real paths, lines and context", () => {
    const s = ok(all.call("search_repository_code", { repository: "reportflow", revision: "v1.1.0", query: "trigger === \"replay\"" }));
    expect(s.matches).toHaveLength(1);
    const m = s.matches[0];
    const disk = fs.readFileSync(path.join(ROOT, "demo-repositories/reportflow/revisions/v1.1.0", m.path), "utf8").split("\n");
    expect(disk[m.line - 1]).toBe(m.text);
    expect(m.context).toContain(`${String(m.line).padStart(4)}| ${m.text}`);
  });
  it("search supports alternatives and path prefixes", () => {
    const s = ok(all.call("search_repository_code", { repository: "resolveai", revision: "v1.2.0", query: "smartCloseJob | archiveClosedIssuesJob", path_prefix: "src/jobs" }));
    expect(s.matches.every((m: Ok) => m.path.startsWith("src/jobs/"))).toBe(true);
    expect(s.totalMatches).toBeGreaterThanOrEqual(2);
  });
});

describe("revision diffs", () => {
  for (const repo of manifest.repositories)
    for (const rev of repo.revisions.filter((r) => r.parent))
      it(`${repo.id} ${rev.parent}..${rev.ref} lists exactly the declared changed files`, () => {
        const d = ok(all.call("get_repository_diff", { repository: repo.id, base: rev.parent, head: rev.ref }));
        expect(d.files.map((f: Ok) => f.path).sort()).toEqual([...rev.changedFiles].sort());
        for (const f of d.files) if (f.status === "modified") expect(f.hunks.length).toBeGreaterThan(0);
      });

  it("hunks carry correct line numbers", () => {
    const d = ok(all.call("get_repository_diff", { repository: "reportflow", base: "v1.0.0", head: "v1.1.0", path: "src/billing/usage-metering.ts" }));
    const head = fs.readFileSync(path.join(ROOT, "demo-repositories/reportflow/revisions/v1.1.0/src/billing/usage-metering.ts"), "utf8").split("\n");
    for (const h of d.files[0].hunks) {
      let n = h.newStart;
      for (const l of h.lines as string[]) {
        if (l.startsWith("-")) continue;
        expect(head[n - 1]).toBe(l.slice(1));
        n++;
      }
    }
    expect(d.files[0].patch).toContain('+    if (execution.trigger === "replay") return;');
  });

  it("added files are reported as added", () => {
    const d = ok(all.call("get_repository_diff", { repository: "resolveai", base: "v1.1.0", head: "v1.2.0" }));
    expect(d.files.find((f: Ok) => f.path === "src/jobs/smart-close.ts").status).toBe("added");
  });
});

describe("access restrictions", () => {
  const rf = createRepositoryConnector({ allowedRepositories: ["reportflow"] });
  it.each([
    "../../tests/benchmarks/reportflow/expectations.ts",
    "../../../lib/agent/prompts.ts",
    "..%2F..%2Ftests",
    "%2e%2e/%2e%2e/evidence",
    "/etc/passwd",
    ".env",
    ".env.local",
    "src/../../../../package.json",
    "src\\..\\..\\README.md",
    "file:///etc/passwd",
    "~/.ssh/id_rsa",
    "src/\0index.ts",
    "./src/index.ts",
  ])("rejects path %j", (p) => {
    const r = rf.call("read_repository_file", { repository: "reportflow", revision: "v1.0.0", path: p });
    expect(r.ok).toBe(false);
  });

  it.each(["lib/agent/prompts.ts", "tests/benchmarks/reportflow/scenarios.ts", "evidence/stripe/smoke.json", "docs/REPORTFLOW.md", "CLAUDE.md", "package-lock.json"])(
    "ValueCompiler file %s is simply not in the repository",
    (p) => {
      const r = rf.call("read_repository_file", { repository: "reportflow", revision: "v1.0.0", path: p });
      expect(r).toMatchObject({ ok: false, error: { code: "not_found" } });
    },
  );

  it("forbids repositories outside the session scope", () => {
    expect(rf.call("list_repository_files", { repository: "resolveai", revision: "v1.0.0" })).toMatchObject({ ok: false, error: { code: "forbidden" } });
    expect(rf.call("list_repository_files", { repository: "valuecompiler", revision: "main" })).toMatchObject({ ok: false, error: { code: "forbidden" } });
    expect(rf.fileLines("resolveai", "v1.0.0", "src/index.ts")).toBeUndefined();
  });

  it("rejects unknown revisions, tools and malformed arguments", () => {
    expect(rf.call("list_repository_files", { repository: "reportflow", revision: "v9.9.9" })).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(rf.call("write_repository_file", { repository: "reportflow" })).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(rf.call("read_repository_file", { repository: "reportflow", revision: "v1.0.0" })).toMatchObject({ ok: false, error: { code: "invalid_arguments" } });
    expect(rf.call("read_repository_file", { repository: "reportflow", revision: "v1.0.0", path: "README.md", start_line: 0 })).toMatchObject({ ok: false });
  });

  it("caps reads at 400 lines", () => {
    const r = ok(rf.call("read_repository_file", { repository: "reportflow", revision: "v1.0.0", path: "src/api/actions.ts", start_line: 1, end_line: 5000 }));
    expect(r.endLine).toBeLessThanOrEqual(400);
  });

  it("path checker normalizes only safe relative paths", () => {
    expect(checkRepositoryPath("src/billing/")).toEqual({ path: "src/billing" });
    expect("error" in checkRepositoryPath("src/.hidden/x.ts")).toBe(true);
  });

  it("tool definitions are the four read-only tools", () => {
    expect(repositoryToolDefinitions().map((t) => t.name)).toEqual(["list_repository_files", "read_repository_file", "search_repository_code", "get_repository_diff"]);
  });
});
