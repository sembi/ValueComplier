/**
 * Source manifest for the (simulated) read-only repository connector.
 * Only files under demo-repositories/<repo>/revisions/<ref>/ with allowlisted extensions are
 * eligible. Benchmarks, ValueCompiler code, prompts, docs and credentials are never included.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const DEMO_ROOT = "demo-repositories";
export const ALLOWED_EXTENSIONS = [".ts", ".md", ".json"] as const;

export interface ManifestFile {
  path: string; // relative to the revision root, POSIX separators
  sha256: string;
  bytes: number;
  lines: number;
}

export interface ManifestRevision {
  ref: string;
  commit: string;
  parent: string | null;
  author: string;
  date: string;
  message: string;
  changedFiles: string[];
  sourceRoot: string; // repo-relative path of the executed source
  files: ManifestFile[];
}

export interface ManifestRepository {
  id: string;
  name: string;
  description: string;
  defaultBranch: string;
  revisions: ManifestRevision[];
}

export interface SourceManifest {
  version: 1;
  repositories: ManifestRepository[];
}

interface RepositoryMetadata {
  id: string;
  name: string;
  description: string;
  defaultBranch: string;
  revisions: Array<Omit<ManifestRevision, "files" | "sourceRoot">>;
}

function walk(dir: string, rel = ""): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith(".")) continue; // no dotfiles (e.g. .env)
    const r = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (entry.name === "node_modules") continue;
      out.push(...walk(dir, r));
    } else if (ALLOWED_EXTENSIONS.some((e) => entry.name.endsWith(e))) out.push(r);
  }
  return out;
}

export function buildManifest(projectRoot: string = process.cwd()): SourceManifest {
  const demoRoot = path.join(projectRoot, DEMO_ROOT);
  const repositories: ManifestRepository[] = [];
  for (const repoDir of fs.readdirSync(demoRoot).sort()) {
    const metaPath = path.join(demoRoot, repoDir, "repository.json");
    if (!fs.existsSync(metaPath)) continue;
    const meta = JSON.parse(fs.readFileSync(metaPath, "utf8")) as RepositoryMetadata;
    if (meta.id !== repoDir) throw new Error(`repository.json id ${meta.id} != directory ${repoDir}`);
    const revisions = meta.revisions.map((rev) => {
      const sourceRoot = `${DEMO_ROOT}/${repoDir}/revisions/${rev.ref}`;
      const abs = path.join(projectRoot, sourceRoot);
      if (!fs.existsSync(abs)) throw new Error(`missing revision directory ${sourceRoot}`);
      const files = walk(abs).map((p) => {
        const buf = fs.readFileSync(path.join(abs, p));
        const text = buf.toString("utf8");
        return {
          path: p,
          sha256: crypto.createHash("sha256").update(buf).digest("hex"),
          bytes: buf.length,
          lines: text.length === 0 ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0),
        };
      });
      return { ...rev, sourceRoot, files };
    });
    repositories.push({ id: meta.id, name: meta.name, description: meta.description, defaultBranch: meta.defaultBranch, revisions });
  }
  return { version: 1, repositories };
}

export const MANIFEST_PATH = "lib/repository/manifest.generated.json";
