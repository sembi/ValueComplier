/**
 * Mechanical validation of source citations against the exact source bundle.
 * A citation is valid only if the repository/revision/path exist, the line range is inside the
 * file, and the excerpt appears verbatim (whitespace-normalised) within those lines.
 */
import type { RepositoryConnector } from "../repository/connector";
import type { SourceReference } from "./schemas";

export const MAX_CITATION_SPAN = 120;

export interface CitationCheck {
  reference: SourceReference;
  valid: boolean;
  problem?: string;
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim();
/** Remove "  12| " style prefixes the model may have copied from tool output. */
const stripLineNumbers = (s: string) =>
  s
    .split("\n")
    .map((l) => l.replace(/^\s*\d+\|\s?/, ""))
    .join("\n");

export function validateCitation(
  connector: RepositoryConnector,
  ref: SourceReference,
  scope: { repository: string; revisions: readonly string[] },
): CitationCheck {
  const bad = (problem: string): CitationCheck => ({ reference: ref, valid: false, problem });
  if (ref.repository !== scope.repository) return bad(`repository must be "${scope.repository}"`);
  if (!scope.revisions.includes(ref.revision)) return bad(`revision must be one of ${scope.revisions.join(", ")}`);
  const lines = connector.fileLines(ref.repository, ref.revision, ref.path);
  if (!lines) return bad(`file "${ref.path}" does not exist at ${ref.repository}@${ref.revision}`);
  if (ref.endLine < ref.startLine) return bad("endLine is before startLine");
  if (ref.endLine > lines.length) return bad(`line range ${ref.startLine}-${ref.endLine} exceeds the file length (${lines.length} lines)`);
  if (ref.endLine - ref.startLine + 1 > MAX_CITATION_SPAN) return bad(`citation spans more than ${MAX_CITATION_SPAN} lines; cite a narrower range`);
  const excerpt = norm(stripLineNumbers(ref.excerpt).replace(/^\.\.\.|\.\.\.$/g, ""));
  if (excerpt.length < 3) return bad("excerpt is empty");
  const window = norm(lines.slice(ref.startLine - 1, ref.endLine).join("\n"));
  if (window.includes(excerpt)) return { reference: ref, valid: true };
  // Allow excerpts that elide the middle with "..." as long as every fragment is present in order.
  const parts = stripLineNumbers(ref.excerpt).split(/\.\.\.|…/).map(norm).filter((p) => p.length > 0);
  if (parts.length > 1) {
    let at = 0;
    let ok = true;
    for (const p of parts) {
      const idx = window.indexOf(p, at);
      if (idx < 0) {
        ok = false;
        break;
      }
      at = idx + p.length;
    }
    if (ok) return { reference: ref, valid: true };
  }
  return bad(`excerpt does not match lines ${ref.startLine}-${ref.endLine} of ${ref.path}`);
}

export function validateCitations(
  connector: RepositoryConnector,
  refs: readonly SourceReference[],
  scope: { repository: string; revisions: readonly string[] },
): CitationCheck[] {
  return refs.map((r) => validateCitation(connector, r, scope));
}
