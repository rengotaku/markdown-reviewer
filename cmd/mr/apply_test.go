package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"markdown-reviewer/internal/reviewstore"
)

const applyBody = "# Title\n\nAlpha line\n\nBravo line\n"

// setupApplyDoc prepares an ingested doc with last_read recorded (via
// setupDoc) plus one open comment anchored to "Bravo line" and one resolved
// comment, and returns the absolute path of the doc.
func setupApplyDoc(t *testing.T) (abs, rel string) {
	t.Helper()
	root := withRoots(t)
	t.Setenv("REVIEWER_CONFIG_DIR", t.TempDir())
	rel = setupDoc(t, root, applyBody)
	if _, err := reviewstore.AddComment("works", rel, reviewstore.Comment{
		ID:     "c-001",
		Scope:  "range",
		Body:   "Bravo を直して",
		Status: reviewstore.StatusOpen,
		Anchor: &reviewstore.Anchor{HeadingPath: []string{"# Title"}, Snippet: "Bravo line", Occurrence: 0},
	}); err != nil {
		t.Fatalf("AddComment c-001: %v", err)
	}
	if _, err := reviewstore.AddComment("works", rel, reviewstore.Comment{
		ID: "c-002", Scope: "file", Body: "done", Status: reviewstore.StatusResolved,
	}); err != nil {
		t.Fatalf("AddComment c-002: %v", err)
	}
	return filepath.Join(root, rel), rel
}

func writeApplyJSON(t *testing.T, body string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), "apply.json")
	if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	return p
}

func readBody(t *testing.T, abs string) string {
	t.Helper()
	b, err := os.ReadFile(abs)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestApply_EditsAndRepliesInOneCall(t *testing.T) {
	abs, rel := setupApplyDoc(t)
	in := writeApplyJSON(t, `{
		"edits":   [{"old": "Alpha line\n", "new": "Alpha line\n\nInserted line\n"}],
		"replies": [{"id": "c-001", "body": "直しました"}]
	}`)

	out, err := captureStdout(t, func() error { return cmdApply([]string{abs, in}) })
	if err != nil {
		t.Fatalf("cmdApply: %v", err)
	}
	if !strings.Contains(out, "edits 1 件, replies 1 件") {
		t.Errorf("stdout = %q, want a summary of the applied counts", out)
	}
	if got := readBody(t, abs); !strings.Contains(got, "Inserted line") {
		t.Fatalf("body = %q, want the edit applied", got)
	}

	c, ok, err := lookupComment(rel, "c-001")
	if err != nil || !ok {
		t.Fatalf("lookupComment: ok=%v err=%v", ok, err)
	}
	if len(c.Replies) != 1 || c.Replies[0].Author != "ai" || !c.Replies[0].AI || c.Replies[0].Body != "直しました" {
		t.Errorf("replies = %+v, want one AI-flagged reply from ai", c.Replies)
	}
	if c.Status != reviewstore.StatusOpen {
		t.Errorf("status = %q, apply must not resolve", c.Status)
	}
	if _, err = time.Parse(time.RFC3339, c.Replies[0].Ts); err != nil {
		t.Errorf("reply ts = %q, want RFC3339: %v", c.Replies[0].Ts, err)
	}
	if _, err = time.Parse(time.RFC3339, c.Ts); err != nil {
		t.Errorf("comment ts = %q, want RFC3339: %v", c.Ts, err)
	}
	if _, ok := reviewstore.ResolveAnchor(readBody(t, abs), *c.Anchor); !ok {
		t.Errorf("anchor %+v no longer resolves after apply", *c.Anchor)
	}

	revs, err := reviewstore.ListRevisions("works", rel)
	if err != nil || len(revs) == 0 {
		t.Fatalf("ListRevisions: %v (len %d)", err, len(revs))
	}
	if revs[0].Author != "ai" {
		t.Errorf("newest revision author = %q, want ai", revs[0].Author)
	}
	if c.Replies[0].RevID != revs[0].ID {
		t.Errorf("reply rev_id = %q, want the apply revision %q", c.Replies[0].RevID, revs[0].ID)
	}

	// The AI's own edit must not trip the drift guard on the next write.
	if err := checkWriteGuard("works", rel, abs, false); err != nil {
		t.Errorf("checkWriteGuard after apply = %v, want nil", err)
	}
}

func TestApply_RepliesOnlyLeavesBodyUntouched(t *testing.T) {
	abs, rel := setupApplyDoc(t)
	in := writeApplyJSON(t, `{"replies": [{"id": "c-001", "body": "確認しました"}]}`)
	if err := cmdApply([]string{abs, in}); err != nil {
		t.Fatalf("cmdApply: %v", err)
	}
	if got := readBody(t, abs); got != applyBody {
		t.Errorf("body changed to %q on a replies-only apply", got)
	}
	c, _, _ := lookupComment(rel, "c-001")
	if len(c.Replies) != 1 {
		t.Fatalf("replies = %+v, want 1", c.Replies)
	}
	if c.Replies[0].RevID != "" || c.Replies[0].Ts == "" {
		t.Errorf("reply = %+v, want ts set and no rev_id without a body edit", c.Replies[0])
	}
}

// Every failure below must leave both the body and the sidecar untouched.
func TestApply_RejectsWithoutWriting(t *testing.T) {
	cases := []struct {
		name, json, wantErr string
	}{
		{"edit not found", `{"edits":[{"old":"Charlie","new":"x"}],"replies":[{"id":"c-001","body":"r"}]}`, "見つかりません"},
		{"edit ambiguous", `{"edits":[{"old":" line","new":"x"}],"replies":[{"id":"c-001","body":"r"}]}`, "2 回以上"},
		{"empty old", `{"edits":[{"old":"","new":"x"}]}`, "old が空"},
		{"unknown reply id", `{"edits":[{"old":"Alpha","new":"A"}],"replies":[{"id":"c-999","body":"r"}]}`, "c-999"},
		{"resolved reply", `{"edits":[{"old":"Alpha","new":"A"}],"replies":[{"id":"c-002","body":"r"}]}`, "resolved"},
		{"empty reply body", `{"edits":[{"old":"Alpha","new":"A"}],"replies":[{"id":"c-001","body":" "}]}`, "body が空"},
		{"unknown field", `{"reply":[{"id":"c-001","body":"r"}]}`, "JSON"},
		{"nothing to do", `{"edits":[],"replies":[]}`, "ありません"},
		{"missing new", `{"edits":[{"old":"Alpha"}]}`, "new がありません"},
		{"null new", `{"edits":[{"old":"Alpha","new":null}]}`, "new がありません"},
		{"trailing JSON value", `{"edits":[{"old":"Alpha","new":"A"}]} {"replies":[{"id":"c-001","body":"r"}]}`, "余分なデータ"},
		{"two replies to one comment", `{"edits":[{"old":"Alpha","new":"A"}],"replies":[{"id":"c-001","body":"r"},{"id":"c-001","body":"s"}]}`, "2 つ"},
		{"trailing garbage", `{"edits":[{"old":"Alpha","new":"A"}]} garbage`, "余分なデータ"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			abs, rel := setupApplyDoc(t)
			err := cmdApply([]string{abs, writeApplyJSON(t, tc.json)})
			if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
				t.Fatalf("err = %v, want it to mention %q", err, tc.wantErr)
			}
			if got := readBody(t, abs); got != applyBody {
				t.Errorf("body changed to %q", got)
			}
			c, _, _ := lookupComment(rel, "c-001")
			if len(c.Replies) != 0 {
				t.Errorf("replies written despite the error: %+v", c.Replies)
			}
		})
	}
}

// The output has to answer what the caller would otherwise read the file or the
// comments again for: where the text landed, and what is still unanswered.
func TestApply_ReportsChangedLinesAndWhatIsLeft(t *testing.T) {
	abs, rel := setupApplyDoc(t)
	if _, err := reviewstore.AddComment("works", rel, reviewstore.Comment{
		ID: "c-003", Scope: "global", Body: "あとで", Status: reviewstore.StatusOpen,
	}); err != nil {
		t.Fatal(err)
	}
	run := func(json string) string {
		out, err := captureStdout(t, func() error { return cmdApply([]string{abs, writeApplyJSON(t, json)}) })
		if err != nil {
			t.Fatalf("cmdApply: %v", err)
		}
		return out
	}

	out := run(`{"edits":[{"old":"Alpha","new":"Zulu"},{"old":"Bravo line\n","new":""}],"replies":[{"id":"c-001","body":"r"}]}`)
	wantIn(t, out, "L3: Zulu line", "L5（削除）", "未返信のコメント: c-003")
	out = run(`{"replies":[{"id":"c-003","body":"r"}]}`)
	wantIn(t, out, "未返信のコメント: なし")
	wantNotIn(t, out, "直した行")
}

func TestApply_ChangedLinesAreShortened(t *testing.T) {
	root := withRoots(t)
	t.Setenv("REVIEWER_CONFIG_DIR", t.TempDir())
	rel := setupDoc(t, root, strings.Repeat("前", 300)+"目印"+strings.Repeat("後", 300)+"\n")
	in := writeApplyJSON(t, `{"edits":[{"old":"目印","new":"新しい語"},{"old":"後\n","new":"後\n\n1\n2\n3\n"}]}`)
	out, err := captureStdout(t, func() error { return cmdApply([]string{filepath.Join(root, rel), in}) })
	if err != nil {
		t.Fatalf("cmdApply: %v", err)
	}
	wantIn(t, out, "L1: …前", "前新しい語後", "後…\n", "L3-5: 1\n")
	for _, l := range strings.Split(out, "\n") {
		if n := len([]rune(l)); n > 120 {
			t.Errorf("line of %d characters: %q", n, l)
		}
	}
}

func TestApply_HelpShowsTheInputFormat(t *testing.T) {
	for _, flag := range []string{"--help", "-h"} {
		out, err := captureStdout(t, func() error { return cmdApply([]string{flag}) })
		if err != nil {
			t.Fatalf("cmdApply %s: %v", flag, err)
		}
		wantIn(t, out, `"edits"`, `"old"`, `"new"`, `"for"`, `"replies"`, `"body"`, "mr apply <path>")
	}
	abs, _ := setupApplyDoc(t)
	if err := cmdApply([]string{abs, writeApplyJSON(t, `{"edits":`)}); err == nil || !strings.Contains(err.Error(), "mr apply --help") {
		t.Errorf("err = %v, want it to point at the format", err)
	}
}

func TestApply_DriftGuard(t *testing.T) {
	abs, rel := setupApplyDoc(t)
	drifted := applyBody + "\nHuman edit\n"
	if err := os.WriteFile(abs, []byte(drifted), 0o644); err != nil {
		t.Fatal(err)
	}
	in := writeApplyJSON(t, `{"edits":[{"old":"Alpha","new":"A"}],"replies":[{"id":"c-001","body":"r"}]}`)

	if err := cmdApply([]string{abs, in}); err == nil || !strings.Contains(err.Error(), "--force") {
		t.Fatalf("err = %v, want the drift guard to block", err)
	}
	if got := readBody(t, abs); got != drifted {
		t.Fatalf("body changed despite the guard: %q", got)
	}

	if err := cmdApply([]string{abs, in, "--force"}); err != nil {
		t.Fatalf("cmdApply --force: %v", err)
	}
	if got := readBody(t, abs); !strings.Contains(got, "A line") || !strings.Contains(got, "Human edit") {
		t.Errorf("body = %q, want the edit applied on top of the human edit", got)
	}
	c, _, _ := lookupComment(rel, "c-001")
	if len(c.Replies) != 1 {
		t.Errorf("replies = %+v, want 1", c.Replies)
	}
}

func TestApply_ReadsStdin(t *testing.T) {
	abs, _ := setupApplyDoc(t)
	r, w, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	old := os.Stdin
	os.Stdin = r
	t.Cleanup(func() { os.Stdin = old })
	if _, err := w.WriteString(`{"edits":[{"old":"Alpha","new":"A"}]}`); err != nil {
		t.Fatal(err)
	}
	_ = w.Close()

	if err := cmdApply([]string{abs}); err != nil {
		t.Fatalf("cmdApply from stdin: %v", err)
	}
	if got := readBody(t, abs); !strings.Contains(got, "A line") {
		t.Errorf("body = %q, want the edit applied", got)
	}
}

// An edit that rewrites the anchored line itself only stays attached if the
// comments are re-anchored on the write path; a plain snippet search would
// lose it.
func TestApply_ReanchorsEditedLine(t *testing.T) {
	abs, rel := setupApplyDoc(t)
	in := writeApplyJSON(t, `{"edits":[{"old":"Bravo line","new":"Bravo row"}]}`)
	if err := cmdApply([]string{abs, in}); err != nil {
		t.Fatalf("cmdApply: %v", err)
	}
	c, _, _ := lookupComment(rel, "c-001")
	if c.Anchor == nil || c.Anchor.Orphan {
		t.Fatalf("anchor = %+v, want it re-anchored, not orphaned", c.Anchor)
	}
	if _, ok := reviewstore.ResolveAnchor(readBody(t, abs), *c.Anchor); !ok {
		t.Errorf("anchor %+v does not resolve against the edited body", *c.Anchor)
	}
}

func TestApply_ExplicitEmptyNewDeletes(t *testing.T) {
	abs, _ := setupApplyDoc(t)
	if err := cmdApply([]string{abs, writeApplyJSON(t, `{"edits":[{"old":"Alpha line\n\n","new":""}]}`)}); err != nil {
		t.Fatalf("cmdApply: %v", err)
	}
	if got := readBody(t, abs); strings.Contains(got, "Alpha") {
		t.Errorf("body = %q, want the matched text deleted", got)
	}
}

// A Web UI save leaves the app-write marker, which makes SyncExternalEdit
// skip the body; apply must still snapshot it before overwriting so the
// human edit stays restorable.
func TestApply_SnapshotsWebUISaveBeforeOverwriting(t *testing.T) {
	abs, rel := setupApplyDoc(t)
	saved := applyBody + "\nSaved from the Web UI\n"
	if err := os.WriteFile(abs, []byte(saved), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := reviewstore.RecordAppWrite("works", rel, saved); err != nil {
		t.Fatal(err)
	}

	in := writeApplyJSON(t, `{"edits":[{"old":"Alpha","new":"A"}]}`)
	if err := cmdApply([]string{abs, in, "--force"}); err != nil {
		t.Fatalf("cmdApply --force: %v", err)
	}
	revs, err := reviewstore.ListRevisions("works", rel)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, m := range revs {
		r, ok, gerr := reviewstore.GetRevision("works", rel, m.ID)
		if gerr == nil && ok && r.Content == saved {
			found = true
		}
	}
	if !found {
		t.Errorf("the Web UI save is not in history; revisions = %+v", revs)
	}
}

// strings.Count would see one non-overlapping "aaa" in "aaaaa"; the start
// positions 0, 1 and 2 all match, so the edit is ambiguous.
func TestApplyEdits_OverlappingMatchIsAmbiguous(t *testing.T) {
	x := "X"
	if _, _, err := applyEdits("aaaaa", []applyEdit{{Old: "aaa", New: &x}}); err == nil || !strings.Contains(err.Error(), "2 回以上") {
		t.Fatalf("err = %v, want an ambiguity error", err)
	}
}
