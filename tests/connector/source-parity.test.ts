import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildManifest, MANIFEST_PATH, type ManifestRevision } from "@/lib/repository/manifest";
import { listRevisions } from "@/lib/runner/registry";

const ROOT = process.cwd();
const manifest = buildManifest(ROOT);
const allRevisions = manifest.repositories.flatMap((r) => r.revisions.map((v) => ({ repo: r.id, rev: v })));
const ALLOWED_EXTERNAL = new Set(["zod"]);

function importSpecifiers(source: string): string[] {
  const specs: string[] = [];
  const re = /(?:^|\s)(?:import|export)\s[^"';]*?from\s*["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)|^\s*import\s*["']([^"']+)["']/gm;
  for (const m of source.matchAll(re)) specs.push(m[1] ?? m[2] ?? m[3]);
  return specs;
}

/** Walks the import graph from src/index.ts; returns reachable files (revision-relative). */
function importGraph(rev: ManifestRevision): { files: Set<string>; externals: Set<string>; escapes: string[] } {
  const root = path.join(ROOT, rev.sourceRoot);
  const files = new Set<string>();
  const externals = new Set<string>();
  const escapes: string[] = [];
  const queue = ["src/index.ts"];
  while (queue.length) {
    const rel = queue.pop()!;
    if (files.has(rel)) continue;
    files.add(rel);
    const src = fs.readFileSync(path.join(root, rel), "utf8");
    for (const spec of importSpecifiers(src)) {
      if (!spec.startsWith(".")) {
        externals.add(spec);
        continue;
      }
      const base = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec));
      if (base.startsWith("..")) {
        escapes.push(`${rel} -> ${spec}`);
        continue;
      }
      const candidates = [`${base}.ts`, `${base}/index.ts`, base];
      const hit = candidates.find((c) => fs.existsSync(path.join(root, c)) && fs.statSync(path.join(root, c)).isFile());
      if (!hit) throw new Error(`unresolved import ${spec} in ${rel}`);
      queue.push(hit);
    }
  }
  return { files, externals, escapes };
}

describe("source manifest", () => {
  it("committed manifest is up to date with the files on disk", () => {
    const committed = JSON.parse(fs.readFileSync(path.join(ROOT, MANIFEST_PATH), "utf8"));
    expect(committed).toEqual(manifest);
  });

  it("contains only demo-repository revision files with safe relative paths", () => {
    for (const { rev } of allRevisions) {
      expect(rev.sourceRoot.startsWith("demo-repositories/")).toBe(true);
      for (const f of rev.files) {
        expect(f.path).not.toMatch(/(^|\/)\.\.?(\/|$)|^\/|\\/);
        expect(f.path).toMatch(/\.(ts|md|json)$/);
        expect(path.basename(f.path).startsWith(".")).toBe(false);
      }
    }
  });
});

describe("executed source == exposed source", () => {
  it("runner registry executes exactly the manifest revisions, from their source roots", () => {
    const registry = fs.readFileSync(path.join(ROOT, "lib/runner/registry.ts"), "utf8");
    const imported = [...registry.matchAll(/from\s+"@\/(demo-repositories\/[^"]+)"/g)].map((m) => m[1]).sort();
    const fromManifest = allRevisions.map(({ rev }) => `${rev.sourceRoot}/src/index`).sort();
    expect(imported).toEqual(fromManifest);
    expect(listRevisions().map((r) => r.sourceRoot).sort()).toEqual(allRevisions.map(({ rev }) => rev.sourceRoot).sort());
  });

  for (const { repo, rev } of allRevisions) {
    it(`${repo}@${rev.ref}: import graph stays inside the revision, uses only allowed packages, and is fully in the manifest`, () => {
      const g = importGraph(rev);
      expect(g.escapes).toEqual([]);
      expect([...g.externals].filter((e) => !ALLOWED_EXTERNAL.has(e))).toEqual([]);
      const manifestPaths = new Set(rev.files.map((f) => f.path));
      for (const f of g.files) expect(manifestPaths.has(f), f).toBe(true);
      // no unreachable source hidden in src/
      const srcFiles = rev.files.map((f) => f.path).filter((p) => p.startsWith("src/") && p.endsWith(".ts"));
      expect(srcFiles.filter((p) => !g.files.has(p))).toEqual([]);
    });
  }
});

describe("revision history", () => {
  for (const repo of manifest.repositories)
    for (const rev of repo.revisions.filter((r) => r.parent))
      it(`${repo.id}@${rev.ref}: actual diff vs ${rev.parent} equals declared changedFiles`, () => {
        const parent = repo.revisions.find((r) => r.ref === rev.parent)!;
        const a = new Map(parent.files.map((f) => [f.path, f.sha256]));
        const b = new Map(rev.files.map((f) => [f.path, f.sha256]));
        const changed = [...new Set([...a.keys(), ...b.keys()])].filter((p) => a.get(p) !== b.get(p)).sort();
        expect(changed).toEqual([...rev.changedFiles].sort());
        expect(changed.length).toBeGreaterThan(0);
      });
});

describe("exposed source does not leak benchmark answers or ValueCompiler internals", () => {
  const DENY = [
    /\bbenchmark/i,
    /\bexpected\b/i,
    /\bover-?bill/i,
    /\bunder-?bill/i,
    /\b(in)?correct(ly)?\b/i,
    /\bbug(gy|s)?\b/i,
    /\bwrong\b/i,
    /\bfix(ed|es)?\b/i,
    /valuecompiler/i,
    /ground truth/i,
    /\bpolicy\b/i,
    /sk_(test|live)_/,
    /STRIPE_SECRET/,
  ];
  for (const { repo, rev } of allRevisions)
    it(`${repo}@${rev.ref}`, () => {
      const hits: string[] = [];
      for (const f of rev.files) {
        const text = fs.readFileSync(path.join(ROOT, rev.sourceRoot, f.path), "utf8");
        text.split("\n").forEach((line, i) => {
          for (const d of DENY) if (d.test(line)) hits.push(`${f.path}:${i + 1}: ${line.trim()}`);
        });
      }
      expect(hits).toEqual([]);
    });
});
