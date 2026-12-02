import fs from "node:fs";
import path from "node:path";

/** Actual investigation evidence (never contains private evaluation criteria). */
export const INVESTIGATION_EVIDENCE_DIR = path.join("evidence", "investigations");

export function writeInvestigationEvidence(record: { kind: string; runId: string }): string {
  const dir = path.join(process.cwd(), INVESTIGATION_EVIDENCE_DIR);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${record.runId}.json`);
  fs.writeFileSync(file, JSON.stringify(record, null, 2) + "\n");
  return file;
}
