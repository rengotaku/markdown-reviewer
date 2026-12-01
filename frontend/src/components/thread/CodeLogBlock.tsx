import { useState } from "react";
import { Box, Link, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import type { Theme } from "@mui/material/styles";
import {
  buildLogRows,
  classifyLogLine,
  splitLogLines,
  type LogLineKind,
} from "@/utils/logLines";

const MONO = 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace';

function lineColor(theme: Theme, kind: LogLineKind): string | undefined {
  if (kind === "error") return theme.palette.error.main;
  if (kind === "prompt") return theme.palette.primary.main;
  return undefined;
}

/** A fenced code block in a comment body, shown as a readable log (#420):
 *  monospace, no wrap + horizontal scroll (toggleable), copy, and a folded
 *  middle for long blocks. All text goes through React, so it is escaped. */
export function CodeLogBlock({ content }: { content: string }) {
  const lines = splitLogLines(content);
  const [wrap, setWrap] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "done" | "failed">("idle");
  const rows = buildLogRows(lines, expanded);

  const copy = async () => {
    try {
      if (!navigator.clipboard) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopyState("done");
    } catch {
      setCopyState("failed");
    }
    setTimeout(() => setCopyState("idle"), 2000);
  };

  return (
    <Box
      data-testid="code-log-block"
      onClick={(e) => e.stopPropagation()}
      sx={(theme) => ({
        my: 0.75,
        borderRadius: 1,
        bgcolor: alpha(theme.palette.text.primary, 0.08),
        overflow: "hidden",
      })}
    >
      <Box sx={{ display: "flex", justifyContent: "flex-end", gap: 1, px: 1, pt: 0.25 }}>
        <Link
          component="button"
          type="button"
          variant="caption"
          underline="hover"
          onClick={() => setWrap((v) => !v)}
          aria-pressed={wrap}
          data-testid="code-log-wrap"
        >
          {wrap ? "折り返さない" : "折り返す"}
        </Link>
        <Link
          component="button"
          type="button"
          variant="caption"
          underline="hover"
          onClick={copy}
          data-testid="code-log-copy"
        >
          {copyState === "done"
            ? "コピーしました"
            : copyState === "failed"
              ? "コピーできませんでした"
              : "コピー"}
        </Link>
      </Box>
      <Box
        data-testid="code-log-body"
        sx={{
          overflowX: "auto",
          px: 1,
          pb: 1,
          fontFamily: MONO,
          fontSize: "0.8em",
          lineHeight: 1.5,
          whiteSpace: wrap ? "pre-wrap" : "pre",
          wordBreak: wrap ? "break-all" : "normal",
        }}
      >
        {rows.map((row) => {
          if (row.kind === "fold") {
            return (
              <Typography
                key={`fold-${row.from}`}
                component="button"
                type="button"
                data-testid="code-log-fold"
                onClick={() => setExpanded(true)}
                sx={(theme) => ({
                  display: "block",
                  width: "100%",
                  textAlign: "left",
                  font: "inherit",
                  cursor: "pointer",
                  border: 0,
                  color: theme.palette.text.secondary,
                  bgcolor: alpha(theme.palette.text.primary, 0.06),
                  "&:hover": { bgcolor: alpha(theme.palette.text.primary, 0.12) },
                })}
              >
                … {row.count} 行を省略
              </Typography>
            );
          }
          const kind = classifyLogLine(row.text);
          return (
            <Box
              key={`line-${row.index}`}
              data-testid="code-log-line"
              data-kind={kind}
              sx={(theme) => ({
                minHeight: "1.5em",
                color: lineColor(theme, kind),
                fontWeight: kind === "plain" ? undefined : 600,
                bgcolor:
                  kind === "error" ? alpha(theme.palette.error.main, 0.12) : undefined,
              })}
            >
              {row.text}
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}
