import fs from "node:fs";
import { buildManifest, MANIFEST_PATH } from "../lib/repository/manifest";
import { buildSourceBundle, BUNDLE_PATH } from "../lib/repository/bundle";

const manifest = buildManifest();
fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + "\n");
fs.writeFileSync(BUNDLE_PATH, JSON.stringify(buildSourceBundle(manifest), null, 1) + "\n");
for (const r of manifest.repositories)
  for (const v of r.revisions) console.log(`${r.id}@${v.ref}: ${v.files.length} files`);
console.log(`wrote ${MANIFEST_PATH} and ${BUNDLE_PATH}`);
