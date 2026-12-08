package handler

import (
	"errors"
	"log/slog"
	"net/http"
	"os"
	"strconv"

	"github.com/gin-gonic/gin"

	"markdown-reviewer/internal/reviewstore"
)

// CommentContext is the resolved on-disk location of a comment, derived by
// searching the (clean) canonical content for the anchor snippet. It is null
// in the JSON when the comment is global or orphaned.
type CommentContext struct {
	HeadingPath []string `json:"heading_path"`
	LineRange   [2]int   `json:"line_range"`
}

// CommentJSON is the AI/UI-facing shape of one comment. The raw Anchor is
// surfaced as-is; Context is the resolved location (nil when global/orphan);
// Orphan flags an anchored comment whose snippet no longer matches.
type CommentJSON struct {
	Anchor  *reviewstore.Anchor  `json:"anchor,omitempty"`
	Context *CommentContext      `json:"context"`
	ID      string               `json:"id"`
	Scope   string               `json:"scope"`
	GroupID string               `json:"group_id,omitempty"`
	Author  string               `json:"author,omitempty"`
	Date    string               `json:"date,omitempty"`
	Ts      string               `json:"ts,omitempty"`
	Body    string               `json:"body"`
	Status  string               `json:"status"`
	Replies []reviewstore.Reply  `json:"replies,omitempty"`
	Anchors []reviewstore.Anchor `json:"anchors,omitempty"`
	AI      bool                 `json:"ai,omitempty"`
	Orphan  bool                 `json:"orphan"`
}

// CommentsSummary is the count breakdown returned alongside the list.
type CommentsSummary struct {
	ByScope  map[string]int `json:"by_scope"`
	ByStatus map[string]int `json:"by_status"`
	Total    int            `json:"total"`
}

// CommentsResponse is the body for GET /api/comments/*path. Comments now come
// from the sidecar review.json (#50), not from in-file markers — the canonical
// file is clean.
type CommentsResponse struct {
	File     string          `json:"file"`
	Root     string          `json:"root"`
	Summary  CommentsSummary `json:"summary"`
	Comments []CommentJSON   `json:"comments"`
}

// aiNormalizedReplies copies replies with AI set on every AI-written one, so
// clients read the flag alone and never re-derive it from legacy author "ai"
// data (#441).
func aiNormalizedReplies(replies []reviewstore.Reply) []reviewstore.Reply {
	if replies == nil {
		return nil
	}
	out := make([]reviewstore.Reply, len(replies))
	for i, r := range replies {
		r.AI = r.IsAI()
		out[i] = r
	}
	return out
}

// buildCommentJSON resolves a stored comment's anchor(s) against content into
// the API shape. A comment may carry a single Anchor, an Anchors slice
// (cross_section / multi-line inline, #162), or neither (global). Every
// anchor that still resolves contributes to context.line_range as
// [min(line), max(line)] across all of them; a comment is only orphan when
// none of its anchors resolve at all.
func buildCommentJSON(content string, c reviewstore.Comment) CommentJSON {
	out := CommentJSON{
		ID: c.ID, Scope: c.Scope, GroupID: c.GroupID,
		Author: c.Author, AI: c.IsAI(), Date: c.Date, Ts: c.Ts, Body: c.Body,
		Status: c.Status, Replies: aiNormalizedReplies(c.Replies),
		Anchor: c.Anchor, Anchors: c.Anchors,
	}
	anchors := reviewstore.AnchorsOf(c)
	if len(anchors) == 0 {
		// Global comment: no anchors, no line context.
		return out
	}
	// Anchors are handed back in their resolved form: when a stored
	// heading_path went stale, ResolveAnchorForDisplay returns a repaired copy,
	// and the client needs that copy — its own resolution is strict, so the
	// stored one would leave the highlight and the "対象" jump dead (#205).
	repairedAnchors := make([]reviewstore.Anchor, len(anchors))
	var headingPath []string
	var lineRange [2]int
	resolved := false
	for i, a := range anchors {
		ra, lr, ok := reviewstore.ResolveAnchorForDisplay(content, a)
		repairedAnchors[i] = ra
		if !ok {
			continue
		}
		if !resolved {
			headingPath = ra.HeadingPath
			lineRange = lr
			resolved = true
			continue
		}
		if lr[0] < lineRange[0] {
			lineRange[0] = lr[0]
		}
		if lr[1] > lineRange[1] {
			lineRange[1] = lr[1]
		}
	}
	// AnchorsOf flattens Anchor ++ Anchors, so split the repaired slice back
	// into the same two fields the request came in with.
	if c.Anchor != nil {
		out.Anchor = &repairedAnchors[0]
		out.Anchors = repairedAnchors[1:]
	} else {
		out.Anchors = repairedAnchors
	}
	if len(out.Anchors) == 0 {
		out.Anchors = nil
	}
	if !resolved {
		out.Orphan = true
		return out
	}
	// A document with no headings resolves to a nil HeadingPath, which would
	// serialize as `null` and break clients that take the declared
	// `heading_path: string[]` contract at face value (#262).
	if headingPath == nil {
		headingPath = []string{}
	}
	out.Context = &CommentContext{HeadingPath: headingPath, LineRange: lineRange}
	return out
}

// ListComments returns the structured comments stored for the file.
func (h *Handler) ListComments(c *gin.Context) {
	full, rel, name, ok := h.resolveRequest(c)
	if !ok {
		return
	}
	content, ok := h.readCanonical(c, full)
	if !ok {
		return
	}
	// Re-anchor after an out-of-band edit (AI file tools bypass PUT) before
	// resolving anchors below. A failure must never block the read — the
	// worst case is the pre-sync behavior (orphans), so log and continue.
	if _, serr := reviewstore.SyncExternalEdit(name, rel, content); serr != nil {
		slog.Warn("external edit sync failed", "root", name, "path", rel, "err", serr)
	}
	review, err := reviewstore.ReadReview(name, rel)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to read review"})
		return
	}

	list := make([]CommentJSON, 0, len(review.Comments))
	sum := CommentsSummary{ByScope: map[string]int{}, ByStatus: map[string]int{}, Total: len(review.Comments)}
	for _, cm := range review.Comments {
		list = append(list, buildCommentJSON(content, cm))
		sum.ByScope[cm.Scope]++
		sum.ByStatus[cm.Status]++
	}
	c.JSON(http.StatusOK, CommentsResponse{File: rel, Root: name, Summary: sum, Comments: list})
}

// CreateCommentRequest is the body for POST /api/comments/*path.
type CreateCommentRequest struct {
	Scope   string               `json:"scope"`
	GroupID string               `json:"group_id"`
	Author  string               `json:"author"`
	Date    string               `json:"date"`
	Body    string               `json:"body"`
	Anchor  *reviewstore.Anchor  `json:"anchor"`
	Anchors []reviewstore.Anchor `json:"anchors"`
	AI      bool                 `json:"ai"`
}

// CreateComment appends a comment to the file's review.json. Requires the file
// to be ingested (review state); a draft yields 409. An anchored comment none
// of whose anchors resolve against the current canonical body is rejected
// with 422 (#347): a 201 carrying `orphan: true` went unnoticed by callers
// that never look at the flag. `?allow_orphan=1` opts back into storing it.
func (h *Handler) CreateComment(c *gin.Context) {
	full, rel, name, ok := h.resolveRequest(c)
	if !ok {
		return
	}
	body, ok := h.readCanonical(c, full)
	if !ok {
		return
	}
	var req CreateCommentRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}
	if req.Scope == "" || req.Body == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "scope and body are required"})
		return
	}
	// Stamp a line fingerprint on each incoming anchor (#287) so a later
	// reanchor can tell "still resolves" apart from "silently resolves to a
	// different line". Any client-supplied line_fingerprint/orphan is
	// discarded — the server always computes its own, never trusts the
	// caller's.
	stampFingerprint(body, req.Anchor)
	for i := range req.Anchors {
		stampFingerprint(body, &req.Anchors[i])
	}
	comment := reviewstore.Comment{
		Scope: req.Scope, GroupID: req.GroupID, Author: req.Author,
		AI:   req.AI || req.Author == reviewstore.AIAuthor,
		Date: req.Date, Body: req.Body, Anchor: req.Anchor, Anchors: req.Anchors,
	}
	if c.Query("allow_orphan") != "1" && buildCommentJSON(body, comment).Orphan {
		c.JSON(http.StatusUnprocessableEntity, gin.H{
			"error": "anchor does not resolve against the current file " +
				"(check heading_path / snippet / occurrence, which is 0-based); " +
				"pass ?allow_orphan=1 to store it as orphan anyway",
		})
		return
	}
	created, err := reviewstore.AddComment(name, rel, comment)
	if err != nil {
		h.writeCommentErr(c, err)
		return
	}
	c.JSON(http.StatusCreated, buildCommentJSON(body, created))
}

// stampFingerprint sets a's LineFingerprint from the line it resolves to in
// content, always overwriting whatever the client sent (Orphan is likewise
// reset to false: a freshly created anchor is never orphan). a may be nil
// (unset Anchor field) or fail to resolve (already an orphan at creation
// time) — both leave LineFingerprint empty, matching pre-#287 behavior.
func stampFingerprint(content string, a *reviewstore.Anchor) {
	reviewstore.StampFingerprint(content, a)
}

// UpdateRequest is the body for PATCH /api/comments/*path?id=... Either field
// may be set: status toggles open/resolved, body edits the comment text.
type UpdateRequest struct {
	Status string `json:"status"`
	Body   string `json:"body"`
}

// UpdateComment changes a comment's status (open/resolved) and/or body.
func (h *Handler) UpdateComment(c *gin.Context) {
	full, rel, name, ok := h.resolveRequest(c)
	if !ok {
		return
	}
	id := c.Query("id")
	if id == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "id query param required"})
		return
	}
	var req UpdateRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}
	if req.Status == "" && req.Body == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "status or body is required"})
		return
	}
	if req.Status != "" &&
		req.Status != reviewstore.StatusOpen &&
		req.Status != reviewstore.StatusResolved {
		c.JSON(http.StatusBadRequest, gin.H{"error": "status must be open or resolved"})
		return
	}

	var updated reviewstore.Comment
	var err error
	if req.Body != "" {
		updated, err = reviewstore.UpdateCommentBody(name, rel, id, req.Body)
	}
	if err == nil && req.Status != "" {
		updated, err = reviewstore.UpdateCommentStatus(name, rel, id, req.Status)
	}
	if err != nil {
		h.writeCommentErr(c, err)
		return
	}
	content, _ := os.ReadFile(full)
	c.JSON(http.StatusOK, buildCommentJSON(string(content), updated))
}

// DeleteComment removes a comment by id.
func (h *Handler) DeleteComment(c *gin.Context) {
	_, rel, name, ok := h.resolveRequest(c)
	if !ok {
		return
	}
	id := c.Query("id")
	if id == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "id query param required"})
		return
	}
	if err := reviewstore.DeleteComment(name, rel, id); err != nil {
		h.writeCommentErr(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}

// ReplyRequest is the body for POST /api/replies/*path?id=...
type ReplyRequest struct {
	Author string `json:"author"`
	Date   string `json:"date"`
	Body   string `json:"body"`
	AI     bool   `json:"ai"`
}

// AddReply appends a threaded reply to a comment.
func (h *Handler) AddReply(c *gin.Context) {
	full, rel, name, ok := h.resolveRequest(c)
	if !ok {
		return
	}
	id := c.Query("id")
	if id == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "id query param required"})
		return
	}
	var req ReplyRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}
	if req.Body == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "body is required"})
		return
	}
	updated, err := reviewstore.AddReply(name, rel, id, reviewstore.Reply{
		Author: req.Author, AI: req.AI || req.Author == reviewstore.AIAuthor,
		Date: req.Date, Body: req.Body,
	})
	if err != nil {
		h.writeCommentErr(c, err)
		return
	}
	content, _ := os.ReadFile(full)
	c.JSON(http.StatusOK, buildCommentJSON(string(content), updated))
}

// replyIndexParam parses the required `index` query param (0-based reply
// position). ok=false means an error response was already written.
func (h *Handler) replyIndexParam(c *gin.Context) (int, bool) {
	raw := c.Query("index")
	if raw == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "index query param required"})
		return 0, false
	}
	idx, err := strconv.Atoi(raw)
	if err != nil || idx < 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "index must be a non-negative integer"})
		return 0, false
	}
	return idx, true
}

// EditReplyRequest is the body for PATCH /api/replies/*path?id=...&index=...
type EditReplyRequest struct {
	Body string `json:"body"`
}

// EditReply updates a single threaded reply's body, addressed by its 0-based
// index under the comment.
func (h *Handler) EditReply(c *gin.Context) {
	full, rel, name, ok := h.resolveRequest(c)
	if !ok {
		return
	}
	id := c.Query("id")
	if id == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "id query param required"})
		return
	}
	index, ok := h.replyIndexParam(c)
	if !ok {
		return
	}
	var req EditReplyRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}
	if req.Body == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "body is required"})
		return
	}
	updated, err := reviewstore.UpdateReplyBody(name, rel, id, index, req.Body)
	if err != nil {
		h.writeCommentErr(c, err)
		return
	}
	content, _ := os.ReadFile(full)
	c.JSON(http.StatusOK, buildCommentJSON(string(content), updated))
}

// DeleteReply removes a single threaded reply by its 0-based index.
func (h *Handler) DeleteReply(c *gin.Context) {
	full, rel, name, ok := h.resolveRequest(c)
	if !ok {
		return
	}
	id := c.Query("id")
	if id == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "id query param required"})
		return
	}
	index, ok := h.replyIndexParam(c)
	if !ok {
		return
	}
	updated, err := reviewstore.DeleteReply(name, rel, id, index)
	if err != nil {
		h.writeCommentErr(c, err)
		return
	}
	content, _ := os.ReadFile(full)
	c.JSON(http.StatusOK, buildCommentJSON(string(content), updated))
}

// readCanonical reads the canonical file, writing the proper error response on
// failure. ok=false means a response was already written.
func (h *Handler) readCanonical(c *gin.Context, full string) (string, bool) {
	data, err := os.ReadFile(full)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			c.JSON(http.StatusNotFound, gin.H{"error": "file not found"})
			return "", false
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to read file"})
		return "", false
	}
	return string(data), true
}

// writeCommentErr maps reviewstore errors to HTTP responses.
func (h *Handler) writeCommentErr(c *gin.Context, err error) {
	switch {
	case errors.Is(err, reviewstore.ErrNotIngested):
		c.JSON(http.StatusConflict, gin.H{"error": "file is not under review; ingest it first"})
	case errors.Is(err, reviewstore.ErrCommentNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": "comment not found"})
	case errors.Is(err, reviewstore.ErrReplyNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": "reply not found"})
	case errors.Is(err, reviewstore.ErrCommentResolved):
		c.JSON(http.StatusConflict, gin.H{"error": "comment is resolved; reopen it first"})
	default:
		c.JSON(http.StatusInternalServerError, gin.H{"error": "comment operation failed"})
	}
}
