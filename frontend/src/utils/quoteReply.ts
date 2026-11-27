/** `> ` before each selected line (an empty line stays a bare `>`), so the
 *  quote renders as one block even across blank lines. */
export function quoteLines(selected: string): string {
  return selected
    .replace(/\r\n?/g, "\n")
    .replace(/^\n+|\n+$/g, "")
    .split("\n")
    .map((line) => (line === "" ? ">" : `> ${line}`))
    .join("\n");
}

/** Inserts the quote at `cursor` on its own lines, followed by a blank line
 *  where the reply continues. */
export function insertQuote(
  value: string,
  cursor: number,
  selected: string
): { value: string; cursor: number } {
  const at = Math.min(Math.max(cursor, 0), value.length);
  const before = value.slice(0, at);
  const after = value.slice(at);
  const lead = before === "" || before.endsWith("\n") ? "" : "\n";
  const inserted = `${lead}${quoteLines(selected)}\n\n`;
  return { value: before + inserted + after, cursor: before.length + inserted.length };
}
