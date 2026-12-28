import { apiClient } from "./client";

// Comment API client for the sidecar review model (#50). Comments live in
// review.json, not in the markdown body; these endpoints read/write them.

/** Content-derived anchor locating a comment in the clean canonical body. */
export interface CommentAnchor {
  // Older sidecars and documents with no headings can omit this or send
  // `null`, so readers must tolerate both (#262).
  heading_path: string[] | null;
  snippet: string;
  occurrence: number;
  // Server-computed (#287): the client never sets these. line_fingerprint
  // backs the backend's silent-mis-anchor detection; orphan flags an anchor
  // known to resolve to the wrong line, which resolveAnchorInBlocks
  // (utils/pmAnchor.ts) must refuse to highlight/jump to.
  line_fingerprint?: string;
  orphan?: boolean;
}

export interface CommentReply {
  author?: string;
  /** Written by an AI (#441). The server also sets it on legacy author "ai" data. */
  ai?: boolean;
  date?: string;
  /** Write time, RFC3339 with seconds. Absent on older data: use `date`. */
  ts?: string;
  /** Revision id `mr apply` created with this reply (body edit); absent otherwise. */
  rev_id?: string;
  /** The lines of that edit made for this comment (#453); absent on older data. */
  edit_lines?: EditLines[];
  /** Passes the comment on instead of answering it (#463): the AI is still due. */
  handoff?: boolean;
  body: string;
}

/** Lines (1-based, inclusive) one edit changed: `old` in the text before the
 *  revision, `new` in the revision. Only removed: no `new`; only added: no `old`. */
export interface EditLines {
  old?: [number, number];
  new?: [number, number];
}

/** Resolved on-disk location of an anchored comment (null = global/orphan). */
export interface CommentContext {
  heading_path: string[] | null;
  line_range: [number, number];
}

export type CommentStatus = "open" | "resolved";
export type CommentScope = "inline" | "block" | "cross_section" | "global";

export interface CommentJSON {
  id: string;
  scope: CommentScope;
  group_id?: string;
  author?: string;
  /** Written by an AI (#441). See CommentReply.ai. */
  ai?: boolean;
  date?: string;
  /** Write time, RFC3339 with seconds. Absent on older data: use `date`. */
  ts?: string;
  body: string;
  status: CommentStatus;
  replies?: CommentReply[];
  anchor?: CommentAnchor;
  /** Multiple anchors for cross-section comments. */
  anchors?: CommentAnchor[];
  context: CommentContext | null;
  orphan: boolean;
}

export interface CommentsSummary {
  by_scope: Record<string, number>;
  by_status: Record<string, number>;
  total: number;
}

export interface CommentsResponse {
  file: string;
  root: string;
  summary: CommentsSummary;
  comments: CommentJSON[];
}

export interface CreateCommentRequest {
  scope: CommentScope;
  body: string;
  author?: string;
  date?: string;
  group_id?: string;
  anchor?: CommentAnchor;
  anchors?: CommentAnchor[];
}

function encodePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

function rootQuery(root: string | undefined, prefix: "?" | "&"): string {
  if (!root) return "";
  return `${prefix}root=${encodeURIComponent(root)}`;
}

export async function listComments(
  path: string,
  root?: string
): Promise<CommentsResponse> {
  return apiClient
    .get(`api/comments/${encodePath(path)}${rootQuery(root, "?")}`)
    .json<CommentsResponse>();
}

// allowOrphan stores the comment even when the server cannot resolve its
// anchor against the file on disk; without it that POST is a 422 (#347).
export async function createComment(
  path: string,
  req: CreateCommentRequest,
  root?: string,
  allowOrphan = false
): Promise<CommentJSON> {
  const query = rootQuery(root, "?");
  const orphanQuery = allowOrphan ? `${query ? "&" : "?"}allow_orphan=1` : "";
  return apiClient
    .post(`api/comments/${encodePath(path)}${query}${orphanQuery}`, { json: req })
    .json<CommentJSON>();
}

export async function setCommentStatus(
  path: string,
  id: string,
  status: CommentStatus,
  root?: string
): Promise<CommentJSON> {
  const sep = root ? "&" : "?";
  return apiClient
    .patch(
      `api/comments/${encodePath(path)}${rootQuery(root, "?")}${sep}id=${encodeURIComponent(id)}`,
      { json: { status } }
    )
    .json<CommentJSON>();
}

export async function editCommentBody(
  path: string,
  id: string,
  body: string,
  root?: string
): Promise<CommentJSON> {
  const sep = root ? "&" : "?";
  return apiClient
    .patch(
      `api/comments/${encodePath(path)}${rootQuery(root, "?")}${sep}id=${encodeURIComponent(id)}`,
      { json: { body } }
    )
    .json<CommentJSON>();
}

export async function deleteComment(
  path: string,
  id: string,
  root?: string
): Promise<void> {
  const sep = root ? "&" : "?";
  await apiClient.delete(
    `api/comments/${encodePath(path)}${rootQuery(root, "?")}${sep}id=${encodeURIComponent(id)}`
  );
}

export async function replyToComment(
  path: string,
  id: string,
  reply: CommentReply,
  root?: string
): Promise<CommentJSON> {
  const sep = root ? "&" : "?";
  return apiClient
    .post(
      `api/replies/${encodePath(path)}${rootQuery(root, "?")}${sep}id=${encodeURIComponent(id)}`,
      { json: reply }
    )
    .json<CommentJSON>();
}

/** Edit one threaded reply's body, addressed by its 0-based index. */
export async function editReply(
  path: string,
  id: string,
  index: number,
  body: string,
  root?: string
): Promise<CommentJSON> {
  const sep = root ? "&" : "?";
  return apiClient
    .patch(
      `api/replies/${encodePath(path)}${rootQuery(root, "?")}${sep}id=${encodeURIComponent(id)}&index=${index}`,
      { json: { body } }
    )
    .json<CommentJSON>();
}

/** Delete one threaded reply, addressed by its 0-based index. */
export async function deleteReply(
  path: string,
  id: string,
  index: number,
  root?: string
): Promise<CommentJSON> {
  const sep = root ? "&" : "?";
  return apiClient
    .delete(
      `api/replies/${encodePath(path)}${rootQuery(root, "?")}${sep}id=${encodeURIComponent(id)}&index=${index}`
    )
    .json<CommentJSON>();
}
