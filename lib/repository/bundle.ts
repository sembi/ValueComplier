/**
 * Source bundle: the exact contents of every manifest file, generated at build time.
 * The repository connector reads ONLY this bundle (never the filesystem), so it works in the
 * production build and cannot reach anything outside demo-repositories/<repo>/revisions/<ref>/.
 */
import fs from "node:fs";
import path from "node:path";
import type { SourceManifest } from "./manifest";

export const BUNDLE_PATH = "lib/repository/source-bundle.generated.json";

export interface SourceBundle {
  version: 1;
  /** repository id -> revision ref -> revision-relative path -> file content */
  contents: Record<string, Record<string, Record<string, string>>>;
}

export function buildSourceBundle(manifest: SourceManifest, projectRoot: string = process.cwd()): SourceBundle {
  const contents: SourceBundle["contents"] = {};
  for (const repo of manifest.repositories) {
    contents[repo.id] = {};
    for (const rev of repo.revisions) {
      const files: Record<string, string> = {};
      for (const f of rev.files) files[f.path] = fs.readFileSync(path.join(projectRoot, rev.sourceRoot, f.path), "utf8");
      contents[repo.id][rev.ref] = files;
    }
  }
  return { version: 1, contents };
}
