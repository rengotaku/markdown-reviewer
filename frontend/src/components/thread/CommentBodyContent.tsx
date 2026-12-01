import { Fragment, useMemo } from "react";
import { splitCommentBody } from "@/utils/commentMarkdown";
import { CodeLogBlock } from "./CodeLogBlock";

/** Children of a comment body that contains fenced code (#420): markdown
 *  between fences stays sanitized HTML, each fence becomes a CodeLogBlock. */
export function CommentBodyContent({ text }: { text: string }) {
  const segments = useMemo(() => splitCommentBody(text), [text]);
  return (
    <>
      {segments.map((seg, i) => (
        <Fragment key={i}>
          {seg.type === "code" ? (
            <CodeLogBlock content={seg.content} />
          ) : (
            // XSS-safe: see commentMarkdown.ts (html:false + unmodified validateLink()).
            <div dangerouslySetInnerHTML={{ __html: seg.html }} />
          )}
        </Fragment>
      ))}
    </>
  );
}
