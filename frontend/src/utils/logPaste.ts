/** A line that starts with a shell prompt: `➜ ...`, `$ ...`, or either one
 *  after a virtualenv name such as `(venv) ➜ ...`. A bare `$VAR` is not a
 *  prompt, so `$` must be followed by whitespace or the end of the line. */
const PROMPT_LINE = /^(\([^)\n]+\)\s*)?(➜|\$(?=\s|$))/m;

/** True when `text` looks like a terminal session (#424), however short. */
export function hasPromptLine(text: string): boolean {
  return PROMPT_LINE.test(text);
}

export interface LogInsertion {
  /** The textarea's new value. */
  value: string;
  /** Where the caret goes afterwards. */
  cursor: number;
  /** What was inserted in place of the paste, and where, so it can be undone. */
  start: number;
  inserted: string;
  raw: string;
}

/** Inserts `pasted` into `value` over [selStart, selEnd) as a ```log fenced
 *  block on its own lines. Null when the paste is not a log: the caller then
 *  lets the browser paste as usual. */
export function insertAsLog(
  value: string,
  selStart: number,
  selEnd: number,
  pasted: string
): LogInsertion | null {
  if (!hasPromptLine(pasted)) return null;
  const raw = pasted.replace(/\r\n?/g, "\n");
  const before = value.slice(0, selStart);
  const after = value.slice(selEnd);
  const lead = before === "" || before.endsWith("\n") ? "" : "\n";
  const inserted = `${lead}\`\`\`log\n${raw.replace(/\n+$/, "")}\n\`\`\`\n`;
  return {
    value: before + inserted + after,
    cursor: before.length + inserted.length,
    start: before.length,
    inserted,
    raw,
  };
}

/** Puts the raw pasted text back where the fenced block went. Null when the
 *  text there has changed since, so the reader's later edits are not lost. */
export function undoLogInsertion(
  value: string,
  insertion: Pick<LogInsertion, "start" | "inserted" | "raw">
): { value: string; cursor: number } | null {
  const { start, inserted, raw } = insertion;
  if (value.slice(start, start + inserted.length) !== inserted) return null;
  return {
    value: value.slice(0, start) + raw + value.slice(start + inserted.length),
    cursor: start + raw.length,
  };
}
