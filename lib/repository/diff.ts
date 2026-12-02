/** Minimal line diff (LCS) producing unified hunks with old/new line numbers. Files are small. */

export interface DiffHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  /** Unified-diff body lines: " ctx", "-removed", "+added". */
  lines: string[];
}

type Op = { kind: "eq" | "del" | "add"; text: string; oldNo: number; newNo: number };

function splitLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

function editScript(a: string[], b: string[]): Op[] {
  const n = a.length;
  const m = b.length;
  // lcs[i][j] = LCS length of a[i..] and b[j..]
  const lcs: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      ops.push({ kind: "eq", text: a[i], oldNo: i + 1, newNo: j + 1 });
      i++;
      j++;
    } else if (j < m && (i === n || lcs[i][j + 1] >= lcs[i + 1][j])) {
      ops.push({ kind: "add", text: b[j], oldNo: i, newNo: j + 1 });
      j++;
    } else {
      ops.push({ kind: "del", text: a[i], oldNo: i + 1, newNo: j });
      i++;
    }
  }
  return ops;
}

export function unifiedHunks(oldText: string, newText: string, context = 3): DiffHunk[] {
  const ops = editScript(splitLines(oldText), splitLines(newText));
  const changed = ops.map((o, idx) => (o.kind === "eq" ? -1 : idx)).filter((x) => x >= 0);
  if (changed.length === 0) return [];

  // Group change indices whose context windows touch.
  const groups: Array<[number, number]> = [];
  for (const idx of changed) {
    const last = groups[groups.length - 1];
    if (last && idx - last[1] <= context * 2 + 1) last[1] = idx;
    else groups.push([idx, idx]);
  }

  return groups.map(([first, lastIdx]) => {
    const start = Math.max(0, first - context);
    const end = Math.min(ops.length - 1, lastIdx + context);
    const slice = ops.slice(start, end + 1);
    const lines = slice.map((o) => (o.kind === "eq" ? " " : o.kind === "del" ? "-" : "+") + o.text);
    const oldLines = slice.filter((o) => o.kind !== "add").length;
    const newLines = slice.filter((o) => o.kind !== "del").length;
    const firstOld = slice.find((o) => o.kind !== "add");
    const firstNew = slice.find((o) => o.kind !== "del");
    return {
      oldStart: firstOld ? firstOld.oldNo : slice[0].oldNo,
      oldLines,
      newStart: firstNew ? firstNew.newNo : slice[0].newNo,
      newLines,
      lines,
    };
  });
}
