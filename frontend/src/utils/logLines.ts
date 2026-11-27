// Pure helpers behind CodeLogBlock (#420): line classification and the
// head/tail folding of long logs.

export type LogLineKind = "prompt" | "error" | "plain";

const PROMPT_RE = /^\s*(\([^)]*\)\s*)?(➜|\$)(\s|$)/;
const ERROR_RE = /✗|Error|error:/;

/** Error wins over prompt: a failing command line should read as a failure. */
export function classifyLogLine(line: string): LogLineKind {
  if (ERROR_RE.test(line)) return "error";
  if (PROMPT_RE.test(line)) return "prompt";
  return "plain";
}

/** Blocks longer than this fold their middle. */
export const FOLD_THRESHOLD = 12;
export const FOLD_HEAD = 4;
export const FOLD_TAIL = 3;

export type LogRow =
  | { kind: "line"; index: number; text: string }
  | { kind: "fold"; from: number; count: number };

/** Splits fenced content into lines, dropping the single trailing newline
 *  markdown-it leaves on a fence's content. */
export function splitLogLines(content: string): string[] {
  const body = content.endsWith("\n") ? content.slice(0, -1) : content;
  return body.split("\n");
}

/**
 * Rows to display. Short blocks and expanded blocks show every line. Otherwise
 * the middle (between the first FOLD_HEAD and last FOLD_TAIL lines) is folded,
 * except lines containing ✗, which stay in place and split the fold.
 */
export function buildLogRows(lines: string[], expanded: boolean): LogRow[] {
  const rows: LogRow[] = [];
  const fold = !expanded && lines.length > FOLD_THRESHOLD;
  const foldStart = FOLD_HEAD;
  const foldEnd = lines.length - FOLD_TAIL;
  let run = 0;
  let runFrom = 0;
  const closeRun = () => {
    if (run > 0) rows.push({ kind: "fold", from: runFrom, count: run });
    run = 0;
  };
  lines.forEach((text, index) => {
    const hidden = fold && index >= foldStart && index < foldEnd && !text.includes("✗");
    if (hidden) {
      if (run === 0) runFrom = index;
      run += 1;
      return;
    }
    closeRun();
    rows.push({ kind: "line", index, text });
  });
  closeRun();
  return rows;
}
