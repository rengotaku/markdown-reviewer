package handler_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"markdown-reviewer/internal/handler"
	"markdown-reviewer/internal/reviewstore"
)

// postJSON issues a request with a JSON body and returns the recorder.
func postJSON(t *testing.T, h *handler.Handler, method, target string, body any) *httptest.ResponseRecorder {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		require.NoError(t, json.NewEncoder(&buf).Encode(body))
	}
	req := httptest.NewRequest(method, target, &buf)
	req.Header.Set("Content-Type", "application/json")
	return serve(h, req)
}

// anchor builds a first-occurrence Anchor; every test in this file needs at
// most one match per heading+snippet pair, so Occurrence is always 0
// (an explicit occ param here would be unparam-flagged dead weight).
func anchor(heading, snippet string) *reviewstore.Anchor {
	a := &reviewstore.Anchor{Snippet: snippet, Occurrence: 0}
	if heading != "" {
		a.HeadingPath = []string{heading}
	}
	return a
}

func TestComments_EmptyWhenNoReview(t *testing.T) {
	useTempReviewStore(t)
	h, root := setupFilesHandler(t)
	require.NoError(t, os.WriteFile(filepath.Join(root, "doc.md"), []byte("# Title\n"), 0o644))

	rec := serve(h, httptest.NewRequest(http.MethodGet, "/api/comments/doc.md", nil))
	require.Equal(t, http.StatusOK, rec.Code)
	var resp handler.CommentsResponse
	require.NoError(t, json.NewDecoder(rec.Body).Decode(&resp))
	assert.Empty(t, resp.Comments)
	assert.Equal(t, 0, resp.Summary.Total)
}

func TestComments_CreateRequiresIngest(t *testing.T) {
	useTempReviewStore(t)
	h, root := setupFilesHandler(t)
	require.NoError(t, os.WriteFile(filepath.Join(root, "doc.md"), []byte("# Title\n"), 0o644))

	rec := postJSON(t, h, http.MethodPost, "/api/comments/doc.md", handler.CreateCommentRequest{
		Scope: "global", Body: "draft への global コメント",
	})
	assert.Equal(t, http.StatusConflict, rec.Code) // not ingested
}

func TestComments_CRUDLifecycle(t *testing.T) {
	useTempReviewStore(t)
	h, root := setupFilesHandler(t)
	content := "# 認証\n\n## トークンの期限\n\n- アクセストークン: 24 時間\n"
	require.NoError(t, os.WriteFile(filepath.Join(root, "doc.md"), []byte(content), 0o644))
	require.Equal(t, http.StatusOK, serve(h, httptest.NewRequest(http.MethodPost, "/api/ingest/doc.md", nil)).Code)

	// Create an anchored comment.
	rec := postJSON(t, h, http.MethodPost, "/api/comments/doc.md", handler.CreateCommentRequest{
		Scope: "inline", Author: "reviewer", Body: "36 時間では？",
		Anchor: anchor("## トークンの期限", "24 時間"),
	})
	require.Equal(t, http.StatusCreated, rec.Code)
	var created handler.CommentJSON
	require.NoError(t, json.NewDecoder(rec.Body).Decode(&created))
	assert.Equal(t, "c-001", created.ID)
	assert.Equal(t, "open", created.Status)
	require.NotNil(t, created.Context, "anchored comment should resolve to a location")
	assert.Equal(t, [2]int{5, 5}, created.Context.LineRange)
	assert.False(t, created.Orphan)

	// Reply + edit the body while still open.
	require.Equal(t, http.StatusOK, postJSON(t, h, http.MethodPost, "/api/replies/doc.md?id=c-001",
		handler.ReplyRequest{Author: "ai", Body: "直しました"}).Code)
	rec = postJSON(t, h, http.MethodPatch, "/api/comments/doc.md?id=c-001",
		handler.UpdateRequest{Body: "やっぱり 48 時間では？"})
	require.Equal(t, http.StatusOK, rec.Code)
	var edited handler.CommentJSON
	require.NoError(t, json.NewDecoder(rec.Body).Decode(&edited))
	assert.Equal(t, "やっぱり 48 時間では？", edited.Body)

	// Resolve, then reply / edit must be rejected (409) until reopened.
	require.Equal(t, http.StatusOK, postJSON(t, h, http.MethodPatch, "/api/comments/doc.md?id=c-001",
		handler.UpdateRequest{Status: "resolved"}).Code)
	assert.Equal(t, http.StatusConflict, postJSON(t, h, http.MethodPost, "/api/replies/doc.md?id=c-001",
		handler.ReplyRequest{Author: "ai", Body: "追記"}).Code)
	assert.Equal(t, http.StatusConflict, postJSON(t, h, http.MethodPatch, "/api/comments/doc.md?id=c-001",
		handler.UpdateRequest{Body: "編集してみる"}).Code)

	// Reopen re-enables editing.
	require.Equal(t, http.StatusOK, postJSON(t, h, http.MethodPatch, "/api/comments/doc.md?id=c-001",
		handler.UpdateRequest{Status: "open"}).Code)
	require.Equal(t, http.StatusOK, postJSON(t, h, http.MethodPatch, "/api/comments/doc.md?id=c-001",
		handler.UpdateRequest{Body: "再編集 OK"}).Code)

	// List reflects status + reply.
	rec = serve(h, httptest.NewRequest(http.MethodGet, "/api/comments/doc.md", nil))
	var list handler.CommentsResponse
	require.NoError(t, json.NewDecoder(rec.Body).Decode(&list))
	require.Len(t, list.Comments, 1)
	require.Len(t, list.Comments[0].Replies, 1)

	// Delete.
	rec = serve(h, httptest.NewRequest(http.MethodDelete, "/api/comments/doc.md?id=c-001", nil))
	assert.Equal(t, http.StatusNoContent, rec.Code)
	rec = serve(h, httptest.NewRequest(http.MethodGet, "/api/comments/doc.md", nil))
	require.NoError(t, json.NewDecoder(rec.Body).Decode(&list))
	assert.Empty(t, list.Comments)
}

// TestComments_AIFlag (#441): whether a turn is the AI's comes from the ai
// flag, not the author name. A client may post under any display name with
// ai:true; a free-form human name without the flag stays human; legacy
// author "ai" data is still reported as AI.
func TestComments_AIFlag(t *testing.T) {
	useTempReviewStore(t)
	h, root := setupFilesHandler(t)
	require.NoError(t, os.WriteFile(filepath.Join(root, "doc.md"), []byte("# Title\n"), 0o644))
	require.Equal(t, http.StatusOK, serve(h, httptest.NewRequest(http.MethodPost, "/api/ingest/doc.md", nil)).Code)

	rec := postJSON(t, h, http.MethodPost, "/api/comments/doc.md", handler.CreateCommentRequest{
		Scope: "global", Author: "claude", AI: true, Body: "AI からの指摘",
	})
	require.Equal(t, http.StatusCreated, rec.Code)
	var created handler.CommentJSON
	require.NoError(t, json.NewDecoder(rec.Body).Decode(&created))
	assert.Equal(t, "claude", created.Author)
	assert.True(t, created.AI)

	require.Equal(t, http.StatusCreated, postJSON(t, h, http.MethodPost, "/api/comments/doc.md",
		handler.CreateCommentRequest{Scope: "global", Author: "claude", Body: "人の指摘"}).Code)

	for _, r := range []handler.ReplyRequest{
		{Author: "claude", AI: true, Body: "AI の返信"},
		{Author: "reviewer", Body: "人の返信"},
		{Author: "ai", Body: "旧形式の AI の返信"},
	} {
		require.Equal(t, http.StatusOK, postJSON(t, h, http.MethodPost, "/api/replies/doc.md?id=c-001", r).Code)
	}

	rec = serve(h, httptest.NewRequest(http.MethodGet, "/api/comments/doc.md", nil))
	var list handler.CommentsResponse
	require.NoError(t, json.NewDecoder(rec.Body).Decode(&list))
	require.Len(t, list.Comments, 2)
	assert.True(t, list.Comments[0].AI)
	assert.False(t, list.Comments[1].AI, "a human named claude without the flag stays human")
	replies := list.Comments[0].Replies
	require.Len(t, replies, 3)
	assert.True(t, replies[0].AI)
	assert.False(t, replies[1].AI)
	assert.True(t, replies[2].AI, "legacy author ai is reported with the flag set")

	// The legacy shape stays readable: a comment stored by an older mr CLI as
	// author "ai" with no flag is still surfaced as AI.
	_, err := reviewstore.AddComment("default", "doc.md", reviewstore.Comment{
		Scope: "global", Author: "ai", Body: "旧形式の AI コメント",
		Replies: []reviewstore.Reply{{Author: "ai", Body: "旧形式の返信"}},
	})
	require.NoError(t, err)
	rec = serve(h, httptest.NewRequest(http.MethodGet, "/api/comments/doc.md", nil))
	require.NoError(t, json.NewDecoder(rec.Body).Decode(&list))
	require.Len(t, list.Comments, 3)
	assert.True(t, list.Comments[2].AI)
	require.Len(t, list.Comments[2].Replies, 1)
	assert.True(t, list.Comments[2].Replies[0].AI)
}

// TestComments_CreateStampsLineFingerprint (#287) confirms the server stamps
// a LineFingerprint onto the stored anchor at creation time, matching the
// markup-stripped/trimmed text of the line it resolved to. Without this,
// reanchorOne (internal/reviewstore/reanchor.go) has no way to tell a healthy
// resolve apart from a silent mis-anchor when the snippet repeats.
func TestComments_CreateStampsLineFingerprint(t *testing.T) {
	useTempReviewStore(t)
	h, root := setupFilesHandler(t)
	content := "# 進捗\n\n| No | 担当 | 状態 |\n|----|------|------|\n| 1 | A | 未対応 |\n| 2 | B | 未対応 |\n"
	require.NoError(t, os.WriteFile(filepath.Join(root, "doc.md"), []byte(content), 0o644))
	require.Equal(t, http.StatusOK, serve(h, httptest.NewRequest(http.MethodPost, "/api/ingest/doc.md", nil)).Code)

	rec := postJSON(t, h, http.MethodPost, "/api/comments/doc.md", handler.CreateCommentRequest{
		Scope: "inline", Body: "Aさんの行についてです",
		Anchor: anchor("# 進捗", "未対応"), // Occurrence: 0 -> A's row (line 5)
	})
	require.Equal(t, http.StatusCreated, rec.Code)
	var created handler.CommentJSON
	require.NoError(t, json.NewDecoder(rec.Body).Decode(&created))
	require.NotNil(t, created.Anchor)
	assert.Equal(t, "| 1 | A | 未対応 |", created.Anchor.LineFingerprint)
	assert.False(t, created.Anchor.Orphan)

	// review.json on disk carries the same fingerprint (not just the
	// in-memory response), confirming it was persisted, not just computed
	// for display.
	review, err := reviewstore.ReadReview("default", "doc.md")
	require.NoError(t, err)
	require.Len(t, review.Comments, 1)
	require.NotNil(t, review.Comments[0].Anchor)
	assert.Equal(t, "| 1 | A | 未対応 |", review.Comments[0].Anchor.LineFingerprint)
}

// TestComments_CreateIgnoresClientSuppliedFingerprint (#287) confirms the
// server never trusts a client-supplied line_fingerprint/orphan: it always
// overwrites them with its own computation, so a malicious or buggy client
// cannot forge a healthy-looking fingerprint (or force a comment to render
// as orphan) at creation time.
func TestComments_CreateIgnoresClientSuppliedFingerprint(t *testing.T) {
	useTempReviewStore(t)
	h, root := setupFilesHandler(t)
	content := "# Title\n\nSome real line of text.\n"
	require.NoError(t, os.WriteFile(filepath.Join(root, "doc.md"), []byte(content), 0o644))
	require.Equal(t, http.StatusOK, serve(h, httptest.NewRequest(http.MethodPost, "/api/ingest/doc.md", nil)).Code)

	forged := anchor("# Title", "Some real line")
	forged.LineFingerprint = "totally forged fingerprint"
	forged.Orphan = true

	rec := postJSON(t, h, http.MethodPost, "/api/comments/doc.md", handler.CreateCommentRequest{
		Scope: "inline", Body: "x", Anchor: forged,
	})
	require.Equal(t, http.StatusCreated, rec.Code)
	var created handler.CommentJSON
	require.NoError(t, json.NewDecoder(rec.Body).Decode(&created))
	require.NotNil(t, created.Anchor)
	assert.Equal(t, "Some real line of text.", created.Anchor.LineFingerprint)
	assert.False(t, created.Anchor.Orphan)
	// And it actually resolves, since the forged Orphan flag was discarded.
	require.NotNil(t, created.Context)
}

// TestComments_CreateRejectsUnresolvableAnchor (#347) confirms an anchored
// POST whose anchor matches nothing in the current body is refused with 422
// and leaves review.json untouched, instead of a 201 carrying orphan: true
// that the caller has to notice on its own. The repro from the issue is an
// off-by-one occurrence on a snippet that appears exactly once.
func TestComments_CreateRejectsUnresolvableAnchor(t *testing.T) {
	useTempReviewStore(t)
	h, root := setupFilesHandler(t)
	content := "# Title\n\nこの文は一回だけ出てくる。\n"
	require.NoError(t, os.WriteFile(filepath.Join(root, "doc.md"), []byte(content), 0o644))
	require.Equal(t, http.StatusOK, serve(h, httptest.NewRequest(http.MethodPost, "/api/ingest/doc.md", nil)).Code)

	second := anchor("# Title", "この文は一回だけ出てくる。")
	second.Occurrence = 1
	missing := anchor("# Title", "本文に無い文")
	cases := map[string]handler.CreateCommentRequest{
		"occurrence past the last match": {Scope: "inline", Body: "x", Anchor: second},
		"snippet absent":                 {Scope: "inline", Body: "x", Anchor: missing},
		"every anchor of a multi-anchor comment unresolvable": {
			Scope: "inline", Body: "x", Anchor: missing,
			Anchors: []reviewstore.Anchor{*second},
		},
	}
	for name, req := range cases {
		t.Run(name, func(t *testing.T) {
			rec := postJSON(t, h, http.MethodPost, "/api/comments/doc.md", req)
			assert.Equal(t, http.StatusUnprocessableEntity, rec.Code)
			assert.Contains(t, rec.Body.String(), "allow_orphan")
		})
	}
	review, err := reviewstore.ReadReview("default", "doc.md")
	require.NoError(t, err)
	assert.Empty(t, review.Comments, "a rejected comment must not be stored")

	// The same snippet at occurrence 0 resolves and is accepted.
	rec := postJSON(t, h, http.MethodPost, "/api/comments/doc.md", handler.CreateCommentRequest{
		Scope: "inline", Body: "x", Anchor: anchor("# Title", "この文は一回だけ出てくる。"),
	})
	require.Equal(t, http.StatusCreated, rec.Code)
}

// TestComments_CreatePartiallyResolvableAnchorsAccepted (#347) pins the
// rejection to the existing orphan definition: a multi-anchor comment is only
// orphan when none of its anchors resolve, so one live anchor is enough.
func TestComments_CreatePartiallyResolvableAnchorsAccepted(t *testing.T) {
	useTempReviewStore(t)
	h, root := setupFilesHandler(t)
	require.NoError(t, os.WriteFile(filepath.Join(root, "doc.md"), []byte("# Title\n\n生きている行\n"), 0o644))
	require.Equal(t, http.StatusOK, serve(h, httptest.NewRequest(http.MethodPost, "/api/ingest/doc.md", nil)).Code)

	rec := postJSON(t, h, http.MethodPost, "/api/comments/doc.md", handler.CreateCommentRequest{
		Scope: "inline", Body: "x", Anchor: anchor("# Title", "生きている行"),
		Anchors: []reviewstore.Anchor{*anchor("# Title", "消えた行")},
	})
	require.Equal(t, http.StatusCreated, rec.Code)
	var created handler.CommentJSON
	require.NoError(t, json.NewDecoder(rec.Body).Decode(&created))
	assert.False(t, created.Orphan)
}

func TestReplies_EditAndDeleteByIndex(t *testing.T) {
	useTempReviewStore(t)
	h, root := setupFilesHandler(t)
	require.NoError(t, os.WriteFile(filepath.Join(root, "doc.md"), []byte("# 見出し\n\n本文\n"), 0o644))
	require.Equal(t, http.StatusOK, serve(h, httptest.NewRequest(http.MethodPost, "/api/ingest/doc.md", nil)).Code)

	require.Equal(t, http.StatusCreated, postJSON(t, h, http.MethodPost, "/api/comments/doc.md",
		handler.CreateCommentRequest{Scope: "global", Body: "全体"}).Code)
	for _, b := range []string{"r0", "r1", "r2"} {
		require.Equal(t, http.StatusOK, postJSON(t, h, http.MethodPost, "/api/replies/doc.md?id=c-001",
			handler.ReplyRequest{Author: "ai", Body: b}).Code)
	}

	// Edit reply at index 1.
	require.Equal(t, http.StatusOK, postJSON(t, h, http.MethodPatch, "/api/replies/doc.md?id=c-001&index=1",
		handler.EditReplyRequest{Body: "r1-edited"}).Code)
	// Delete reply at index 0; the rest shift down.
	rec := serve(h, httptest.NewRequest(http.MethodDelete, "/api/replies/doc.md?id=c-001&index=0", nil))
	require.Equal(t, http.StatusOK, rec.Code)
	var updated handler.CommentJSON
	require.NoError(t, json.NewDecoder(rec.Body).Decode(&updated))
	require.Len(t, updated.Replies, 2)
	assert.Equal(t, "r1-edited", updated.Replies[0].Body)
	assert.Equal(t, "r2", updated.Replies[1].Body)

	// Missing / bad index → 400; out-of-range → 404.
	assert.Equal(t, http.StatusBadRequest, postJSON(t, h, http.MethodPatch, "/api/replies/doc.md?id=c-001",
		handler.EditReplyRequest{Body: "x"}).Code)
	assert.Equal(t, http.StatusNotFound, serve(h,
		httptest.NewRequest(http.MethodDelete, "/api/replies/doc.md?id=c-001&index=9", nil)).Code)

	// Resolved comment → reply mutations 409.
	require.Equal(t, http.StatusOK, postJSON(t, h, http.MethodPatch, "/api/comments/doc.md?id=c-001",
		handler.UpdateRequest{Status: "resolved"}).Code)
	assert.Equal(t, http.StatusConflict, postJSON(t, h, http.MethodPatch, "/api/replies/doc.md?id=c-001&index=0",
		handler.EditReplyRequest{Body: "y"}).Code)
	assert.Equal(t, http.StatusConflict, serve(h,
		httptest.NewRequest(http.MethodDelete, "/api/replies/doc.md?id=c-001&index=0", nil)).Code)
}

// TestComments_OrphanWhenSnippetMissing also covers the ?allow_orphan=1
// opt-in (#347): without it this POST is a 422, with it the pre-#347
// behavior (201 + orphan: true) is kept.
func TestComments_OrphanWhenSnippetMissing(t *testing.T) {
	useTempReviewStore(t)
	h, root := setupFilesHandler(t)
	require.NoError(t, os.WriteFile(filepath.Join(root, "doc.md"), []byte("# Title\n\nbody\n"), 0o644))
	require.Equal(t, http.StatusOK, serve(h, httptest.NewRequest(http.MethodPost, "/api/ingest/doc.md", nil)).Code)

	rec := postJSON(t, h, http.MethodPost, "/api/comments/doc.md?allow_orphan=1", handler.CreateCommentRequest{
		Scope: "inline", Body: "x", Anchor: anchor("", "存在しない"),
	})
	require.Equal(t, http.StatusCreated, rec.Code)
	var created handler.CommentJSON
	require.NoError(t, json.NewDecoder(rec.Body).Decode(&created))
	assert.True(t, created.Orphan)
	assert.Nil(t, created.Context)
}

// multiAnchorContent backs the C1-C5 buildCommentJSON cases (#162): headings
// with resolvable lines at 5, 9, and 11 so multi-anchor comments span a real
// line_range.
//
//	1  # 認証
//	2
//	3  ## トークンの期限
//	4
//	5  - アクセストークン: 24 時間
//	6
//	7  ## エラー
//	8
//	9  - 詳細1: 42
//	10
//	11 - 詳細2: 99
const multiAnchorContent = "# 認証\n\n## トークンの期限\n\n- アクセストークン: 24 時間\n\n" +
	"## エラー\n\n- 詳細1: 42\n\n- 詳細2: 99\n"

// C1: Anchor only — line_range stays "[n,n]" and orphan=false, matching the
// pre-#162 single-anchor shape exactly (also covered end-to-end by
// TestComments_CRUDLifecycle).
func TestBuildCommentJSON_C1_SingleAnchorUnchanged(t *testing.T) {
	useTempReviewStore(t)
	h, root := setupFilesHandler(t)
	require.NoError(t, os.WriteFile(filepath.Join(root, "doc.md"), []byte(multiAnchorContent), 0o644))
	require.Equal(t, http.StatusOK, serve(h, httptest.NewRequest(http.MethodPost, "/api/ingest/doc.md", nil)).Code)

	rec := postJSON(t, h, http.MethodPost, "/api/comments/doc.md", handler.CreateCommentRequest{
		Scope: "inline", Body: "x", Anchor: anchor("## トークンの期限", "24 時間"),
	})
	require.Equal(t, http.StatusCreated, rec.Code)
	var created handler.CommentJSON
	require.NoError(t, json.NewDecoder(rec.Body).Decode(&created))
	require.NotNil(t, created.Context)
	assert.Equal(t, [2]int{5, 5}, created.Context.LineRange)
	assert.False(t, created.Orphan)
}

// C2: Anchor(L5) + Anchors(L9, L11) — line_range becomes [min,max] across all
// resolved anchors.
func TestBuildCommentJSON_C2_MultiAnchorLineRangeSpansAll(t *testing.T) {
	useTempReviewStore(t)
	h, root := setupFilesHandler(t)
	require.NoError(t, os.WriteFile(filepath.Join(root, "doc.md"), []byte(multiAnchorContent), 0o644))
	require.Equal(t, http.StatusOK, serve(h, httptest.NewRequest(http.MethodPost, "/api/ingest/doc.md", nil)).Code)

	rec := postJSON(t, h, http.MethodPost, "/api/comments/doc.md", handler.CreateCommentRequest{
		Scope: "inline", Body: "x",
		Anchor: anchor("## トークンの期限", "24 時間"),
		Anchors: []reviewstore.Anchor{
			*anchor("## エラー", "詳細1: 42"),
			*anchor("## エラー", "詳細2: 99"),
		},
	})
	require.Equal(t, http.StatusCreated, rec.Code)
	var created handler.CommentJSON
	require.NoError(t, json.NewDecoder(rec.Body).Decode(&created))
	require.NotNil(t, created.Context)
	assert.Equal(t, [2]int{5, 11}, created.Context.LineRange)
	assert.False(t, created.Orphan)
}

// C3: Anchor unresolvable, one of Anchors resolvable — orphan=false, and
// line_range is computed only from the anchor(s) that actually resolved.
func TestBuildCommentJSON_C3_PartiallyResolvedIsNotOrphan(t *testing.T) {
	useTempReviewStore(t)
	h, root := setupFilesHandler(t)
	require.NoError(t, os.WriteFile(filepath.Join(root, "doc.md"), []byte(multiAnchorContent), 0o644))
	require.Equal(t, http.StatusOK, serve(h, httptest.NewRequest(http.MethodPost, "/api/ingest/doc.md", nil)).Code)

	rec := postJSON(t, h, http.MethodPost, "/api/comments/doc.md", handler.CreateCommentRequest{
		Scope:  "inline",
		Body:   "x",
		Anchor: anchor("", "存在しない"),
		Anchors: []reviewstore.Anchor{
			*anchor("## エラー", "詳細1: 42"),
		},
	})
	require.Equal(t, http.StatusCreated, rec.Code)
	var created handler.CommentJSON
	require.NoError(t, json.NewDecoder(rec.Body).Decode(&created))
	require.NotNil(t, created.Context)
	assert.Equal(t, [2]int{9, 9}, created.Context.LineRange)
	assert.False(t, created.Orphan)
}

// C4: every anchor fails to resolve — orphan=true, context nil. Created via
// ?allow_orphan=1 since an unresolvable POST is otherwise a 422 (#347).
func TestBuildCommentJSON_C4_AllUnresolvedIsOrphan(t *testing.T) {
	useTempReviewStore(t)
	h, root := setupFilesHandler(t)
	require.NoError(t, os.WriteFile(filepath.Join(root, "doc.md"), []byte(multiAnchorContent), 0o644))
	require.Equal(t, http.StatusOK, serve(h, httptest.NewRequest(http.MethodPost, "/api/ingest/doc.md", nil)).Code)

	rec := postJSON(t, h, http.MethodPost, "/api/comments/doc.md?allow_orphan=1", handler.CreateCommentRequest{
		Scope:  "inline",
		Body:   "x",
		Anchor: anchor("", "存在しない1"),
		Anchors: []reviewstore.Anchor{
			*anchor("", "存在しない2"),
		},
	})
	require.Equal(t, http.StatusCreated, rec.Code)
	var created handler.CommentJSON
	require.NoError(t, json.NewDecoder(rec.Body).Decode(&created))
	assert.Nil(t, created.Context)
	assert.True(t, created.Orphan)
}

// C5: global comment (no anchor(s)) — context nil, orphan=false; existing
// behavior must be unaffected by the multi-anchor resolution added for #162.
func TestBuildCommentJSON_C5_GlobalUnaffected(t *testing.T) {
	useTempReviewStore(t)
	h, root := setupFilesHandler(t)
	require.NoError(t, os.WriteFile(filepath.Join(root, "doc.md"), []byte(multiAnchorContent), 0o644))
	require.Equal(t, http.StatusOK, serve(h, httptest.NewRequest(http.MethodPost, "/api/ingest/doc.md", nil)).Code)

	rec := postJSON(t, h, http.MethodPost, "/api/comments/doc.md", handler.CreateCommentRequest{
		Scope: "global", Body: "全体コメント",
	})
	require.Equal(t, http.StatusCreated, rec.Code)
	var created handler.CommentJSON
	require.NoError(t, json.NewDecoder(rec.Body).Decode(&created))
	assert.Nil(t, created.Context)
	assert.False(t, created.Orphan)
}

// C6: A document with no headings resolves an anchor but has no heading
// stack. heading_path must still serialize as `[]`, never `null` — the
// frontend takes the declared `string[]` contract at face value and crashed on
// null (#262).
func TestBuildCommentJSON_C6_HeadinglessDocEmitsEmptyHeadingPath(t *testing.T) {
	useTempReviewStore(t)
	h, root := setupFilesHandler(t)
	const headingless = "- \u30b9\u30b1\u30b8\u30e5\u30fc\u30eb\u3092\u78ba\u5b9a\u3055\u305b\u308b\n- \u6b8b\u3063\u3066\u3044\u308b\u4f5c\u696d\u3092\u7d42\u308f\u3089\u305b\u308b\n"
	require.NoError(t, os.WriteFile(filepath.Join(root, "doc.md"), []byte(headingless), 0o644))
	require.Equal(t, http.StatusOK, serve(h, httptest.NewRequest(http.MethodPost, "/api/ingest/doc.md", nil)).Code)

	rec := postJSON(t, h, http.MethodPost, "/api/comments/doc.md", handler.CreateCommentRequest{
		Scope: "inline", Body: "x", Anchor: anchor("", "\u30b9\u30b1\u30b8\u30e5\u30fc\u30eb\u3092\u78ba\u5b9a"),
	})
	require.Equal(t, http.StatusCreated, rec.Code)

	// Decode into the wire shape: a typed decode would turn both null and []
	// into a nil slice and hide the regression.
	var wire struct {
		Context *struct {
			HeadingPath *[]string `json:"heading_path"`
		} `json:"context"`
		Orphan bool `json:"orphan"`
	}
	require.NoError(t, json.NewDecoder(rec.Body).Decode(&wire))
	assert.False(t, wire.Orphan)
	require.NotNil(t, wire.Context)
	require.NotNil(t, wire.Context.HeadingPath, "heading_path must not be null")
	assert.Empty(t, *wire.Context.HeadingPath)
}

func TestComments_NonMarkdownRejected(t *testing.T) {
	useTempReviewStore(t)
	h, _ := setupFilesHandler(t)
	rec := serve(h, httptest.NewRequest(http.MethodGet, "/api/comments/notes.txt", nil))
	assert.Equal(t, http.StatusBadRequest, rec.Code)
}

func TestReviewMarkdown_OpenOnly(t *testing.T) {
	useTempReviewStore(t)
	h, root := setupFilesHandler(t)
	content := "# 認証\n\n## トークンの期限\n\n- アクセストークン: 24 時間\n"
	require.NoError(t, os.WriteFile(filepath.Join(root, "doc.md"), []byte(content), 0o644))
	require.Equal(t, http.StatusOK, serve(h, httptest.NewRequest(http.MethodPost, "/api/ingest/doc.md", nil)).Code)
	require.Equal(t, http.StatusCreated, postJSON(t, h, http.MethodPost, "/api/comments/doc.md",
		handler.CreateCommentRequest{Scope: "global", Body: "open のまま"}).Code)
	require.Equal(t, http.StatusCreated, postJSON(t, h, http.MethodPost, "/api/comments/doc.md",
		handler.CreateCommentRequest{Scope: "global", Body: "解決済み"}).Code)
	require.Equal(t, http.StatusOK, postJSON(t, h, http.MethodPatch, "/api/comments/doc.md?id=c-002",
		handler.UpdateRequest{Status: "resolved"}).Code)

	rec := serve(h, httptest.NewRequest(http.MethodGet, "/api/review/doc.md", nil))
	require.Equal(t, http.StatusOK, rec.Code)
	md := rec.Body.String()
	assert.Contains(t, md, "open のまま")
	assert.NotContains(t, md, "解決済み")
}

// A handoff is stored by `mr apply`; every reader must be able to tell it from
// an answer (#463).
func TestHandoffIsToldApartFromAReply(t *testing.T) {
	useTempReviewStore(t)
	h, root := setupFilesHandler(t)
	require.NoError(t, os.WriteFile(filepath.Join(root, "doc.md"), []byte("# 手順\n"), 0o644))
	require.Equal(t, http.StatusOK, serve(h, httptest.NewRequest(http.MethodPost, "/api/ingest/doc.md", nil)).Code)
	require.Equal(t, http.StatusCreated, postJSON(t, h, http.MethodPost, "/api/comments/doc.md",
		handler.CreateCommentRequest{Scope: "global", Body: "チケットも直して"}).Code)
	for _, r := range []reviewstore.Reply{
		{Author: "ai", AI: true, Body: "本文は直しました"},
		{Author: "ai", AI: true, Handoff: true, Body: "チケットを直す"},
	} {
		_, err := reviewstore.AddReply("default", "doc.md", "c-001", r)
		require.NoError(t, err)
	}

	md := serve(h, httptest.NewRequest(http.MethodGet, "/api/review/doc.md", nil)).Body.String()
	assert.Contains(t, md, "  - 返信 (ai): 本文は直しました\n")
	assert.Contains(t, md, "  - 引き継ぎ (ai): チケットを直す\n")

	var got handler.CommentsResponse
	require.NoError(t, json.Unmarshal(serve(h, httptest.NewRequest(http.MethodGet, "/api/comments/doc.md", nil)).Body.Bytes(), &got))
	require.Len(t, got.Comments, 1)
	require.Len(t, got.Comments[0].Replies, 2)
	assert.False(t, got.Comments[0].Replies[0].Handoff)
	assert.True(t, got.Comments[0].Replies[1].Handoff)
}

// D2: a single-anchor comment's rendered Markdown must not change at all from
// before #162 — same "見出し(L行)" / snippet block as always (backward compat
// with `mr review`/`mr comments`, cmd/mr/format.go).
func TestReviewMarkdown_D2_SingleAnchorUnchanged(t *testing.T) {
	useTempReviewStore(t)
	h, root := setupFilesHandler(t)
	content := "# 認証\n\n## トークンの期限\n\n- アクセストークン: 24 時間\n"
	require.NoError(t, os.WriteFile(filepath.Join(root, "doc.md"), []byte(content), 0o644))
	require.Equal(t, http.StatusOK, serve(h, httptest.NewRequest(http.MethodPost, "/api/ingest/doc.md", nil)).Code)
	require.Equal(t, http.StatusCreated, postJSON(t, h, http.MethodPost, "/api/comments/doc.md",
		handler.CreateCommentRequest{
			Scope: "inline", Body: "36 時間では？",
			Anchor: anchor("## トークンの期限", "24 時間"),
		}).Code)

	rec := serve(h, httptest.NewRequest(http.MethodGet, "/api/review/doc.md", nil))
	require.Equal(t, http.StatusOK, rec.Code)
	md := rec.Body.String()
	assert.Contains(t, md, "## c-001 [inline] ## トークンの期限 (L5)\n\n")
	assert.Contains(t, md, "> 対象: 24 時間\n\n")
}

// D1: a multi-anchor comment lists every anchor's "見出し(L行)" label, joined
// the same way as `mr review`/`mr comments` (cmd/mr/format.go).
func TestReviewMarkdown_D1_MultiAnchorListsEveryLocation(t *testing.T) {
	useTempReviewStore(t)
	h, root := setupFilesHandler(t)
	require.NoError(t, os.WriteFile(filepath.Join(root, "doc.md"), []byte(multiAnchorContent), 0o644))
	require.Equal(t, http.StatusOK, serve(h, httptest.NewRequest(http.MethodPost, "/api/ingest/doc.md", nil)).Code)
	require.Equal(t, http.StatusCreated, postJSON(t, h, http.MethodPost, "/api/comments/doc.md",
		handler.CreateCommentRequest{
			Scope: "inline", Body: "複数行コメント",
			Anchor: anchor("## トークンの期限", "24 時間"),
			Anchors: []reviewstore.Anchor{
				*anchor("## エラー", "詳細1: 42"),
			},
		}).Code)

	rec := serve(h, httptest.NewRequest(http.MethodGet, "/api/review/doc.md", nil))
	require.Equal(t, http.StatusOK, rec.Code)
	md := rec.Body.String()
	assert.Contains(t, md, "## c-001 [inline] ## トークンの期限 (L5), ## エラー (L9)\n\n")
	assert.Contains(t, md, "> 対象: 24 時間\n\n")
	assert.Contains(t, md, "> 対象: 詳細1: 42\n\n")
}

// D3: when one anchor is orphaned, resolved anchors still show their line
// number and the orphan is called out inline alongside them.
func TestReviewMarkdown_D3_PartialOrphanIsCalledOutInline(t *testing.T) {
	useTempReviewStore(t)
	h, root := setupFilesHandler(t)
	require.NoError(t, os.WriteFile(filepath.Join(root, "doc.md"), []byte(multiAnchorContent), 0o644))
	require.Equal(t, http.StatusOK, serve(h, httptest.NewRequest(http.MethodPost, "/api/ingest/doc.md", nil)).Code)
	require.Equal(t, http.StatusCreated, postJSON(t, h, http.MethodPost, "/api/comments/doc.md",
		handler.CreateCommentRequest{
			Scope: "inline", Body: "一部 orphan",
			Anchor: anchor("## トークンの期限", "24 時間"),
			Anchors: []reviewstore.Anchor{
				*anchor("", "存在しないテキスト"),
			},
		}).Code)

	rec := serve(h, httptest.NewRequest(http.MethodGet, "/api/review/doc.md", nil))
	require.Equal(t, http.StatusOK, rec.Code)
	md := rec.Body.String()
	assert.Contains(t, md, "## c-001 [inline] ## トークンの期限 (L5), ⚠ orphan（対象テキストが見つかりません）\n\n")
}

// Reopening and editing in one request works; editing alone stays refused, and
// a refused request changes nothing.
func TestUpdateComment_ReopenAndEditTogether(t *testing.T) {
	useTempReviewStore(t)
	h, root := setupFilesHandler(t)
	require.NoError(t, os.WriteFile(filepath.Join(root, "doc.md"), []byte("# doc\n"), 0o644))
	require.Equal(t, http.StatusOK, serve(h, httptest.NewRequest(http.MethodPost, "/api/ingest/doc.md", nil)).Code)
	rec := postJSON(t, h, http.MethodPost, "/api/comments/doc.md", handler.CreateCommentRequest{Scope: "global", Body: "before"})
	require.Equal(t, http.StatusCreated, rec.Code)

	patch := func(status, body string) (int, handler.CommentJSON) {
		rec := postJSON(t, h, http.MethodPatch, "/api/comments/doc.md?id=c-001", handler.UpdateRequest{Status: status, Body: body})
		var got handler.CommentJSON
		_ = json.NewDecoder(rec.Body).Decode(&got)
		return rec.Code, got
	}

	code, got := patch("resolved", "edited while closing")
	require.Equal(t, http.StatusOK, code)
	assert.Equal(t, "resolved", got.Status)
	assert.Equal(t, "edited while closing", got.Body)

	code, _ = patch("", "refused")
	assert.Equal(t, http.StatusConflict, code)
	code, _ = patch("resolved", "refused")
	assert.Equal(t, http.StatusConflict, code)

	code, got = patch("open", "after")
	require.Equal(t, http.StatusOK, code)
	assert.Equal(t, "open", got.Status)
	assert.Equal(t, "after", got.Body)
}
