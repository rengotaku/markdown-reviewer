package main

import (
	"slices"
	"strings"
	"testing"

	"markdown-reviewer/internal/reviewstore"
)

// setupTwoOpen adds a second open comment to the standard apply doc.
func setupTwoOpen(t *testing.T) (abs, rel string) {
	t.Helper()
	abs, rel = setupApplyDoc(t)
	if _, err := reviewstore.AddComment("works", rel, reviewstore.Comment{
		ID: "c-003", Scope: "global", Body: "Alpha も", Status: reviewstore.StatusOpen,
	}); err != nil {
		t.Fatal(err)
	}
	return abs, rel
}

func lastReplyOf(t *testing.T, rel, id string) reviewstore.Reply {
	t.Helper()
	r, err := reviewstore.ReadReview("works", rel)
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range r.Comments {
		if c.ID == id && len(c.Replies) > 0 {
			return c.Replies[len(c.Replies)-1]
		}
	}
	t.Fatalf("no reply on %s", id)
	return reviewstore.Reply{}
}

// #453: each reply records its own edits' lines, not the whole revision's.
func TestApply_RecordsEditLinesPerReply(t *testing.T) {
	abs, rel := setupTwoOpen(t)
	in := writeApplyJSON(t, `{
		"edits": [
			{"old": "Bravo line", "new": "Bravo 1\nBravo 2", "for": ["c-001"]},
			{"old": "Alpha line\n", "new": "Alpha 1\n\nAlpha 2\n", "for": ["c-003"]}
		],
		"replies": [{"id": "c-001", "body": "a"}, {"id": "c-003", "body": "b"}]
	}`)
	if _, err := captureStdout(t, func() error { return cmdApply([]string{abs, in}) }); err != nil {
		t.Fatal(err)
	}
	// Title, blank, Alpha 1, blank, Alpha 2, blank, Bravo 1, Bravo 2.
	bravo, alpha := lastReplyOf(t, rel, "c-001"), lastReplyOf(t, rel, "c-003")
	if want := [][2]int{{7, 8}}; !slices.Equal(bravo.EditLines, want) {
		t.Errorf("c-001 edit_lines = %v, want %v (shifted by the later edit above it)", bravo.EditLines, want)
	}
	if want := [][2]int{{3, 5}}; !slices.Equal(alpha.EditLines, want) {
		t.Errorf("c-003 edit_lines = %v, want %v", alpha.EditLines, want)
	}
	if bravo.RevID == "" || bravo.RevID != alpha.RevID {
		t.Errorf("rev ids = %q, %q, want the same revision", bravo.RevID, alpha.RevID)
	}
}

func TestApply_ReplyWithoutItsOwnEditHasNoRevision(t *testing.T) {
	abs, rel := setupTwoOpen(t)
	in := writeApplyJSON(t, `{
		"edits": [{"old": "Alpha line\n\n", "new": "", "for": ["c-001"]}],
		"replies": [{"id": "c-001", "body": "消しました"}, {"id": "c-003", "body": "答えだけ"}]
	}`)
	if _, err := captureStdout(t, func() error { return cmdApply([]string{abs, in}) }); err != nil {
		t.Fatal(err)
	}
	if got := lastReplyOf(t, rel, "c-001"); !slices.Equal(got.EditLines, [][2]int{{3, 3}}) {
		t.Errorf("deletion edit_lines = %v, want the line it was on", got.EditLines)
	}
	if got := lastReplyOf(t, rel, "c-003"); got.RevID != "" || got.EditLines != nil {
		t.Errorf("answer-only reply = %+v, want no revision", got)
	}
}

func TestApply_RejectsUnclearEditTarget(t *testing.T) {
	for name, tc := range map[string]struct{ edit, want string }{
		"missing for with two replies": {`{"old": "Alpha line", "new": "x"}`, "for がありません"},
		"for names no reply":           {`{"old": "Alpha line", "new": "x", "for": ["c-009"]}`, "replies にありません"},
	} {
		t.Run(name, func(t *testing.T) {
			abs, _ := setupTwoOpen(t)
			before := readBody(t, abs)
			in := writeApplyJSON(t, `{"edits": [`+tc.edit+`], "replies": [{"id": "c-001", "body": "a"}, {"id": "c-003", "body": "b"}]}`)
			err := cmdApply([]string{abs, in})
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("err = %v, want %q", err, tc.want)
			}
			if readBody(t, abs) != before {
				t.Error("body changed by a rejected apply")
			}
		})
	}
}

func TestEditLinesFor_CountsFromBelowTheHint(t *testing.T) {
	updated := "<!-- markdown-reviewer\nhint\n-->\n\n# T\n\nnew\n"
	at := strings.Index(updated, "new")
	x := "new"
	got := editLinesFor("c-001", updated, []applyEdit{{Old: "old", New: &x}}, []span{{at, at + 3}})
	if want := [][2]int{{3, 3}}; !slices.Equal(got, want) {
		t.Errorf("lines = %v, want %v", got, want)
	}
}

func TestShiftSpans(t *testing.T) {
	spans := []span{{0, 3}, {10, 12}, {4, 8}}
	shiftSpans(spans, 5, 2, 6) // [5,7) becomes 6 bytes long
	if want := []span{{0, 3}, {14, 16}, {4, 12}}; !slices.Equal(spans, want) {
		t.Errorf("spans = %v, want %v", spans, want)
	}
}
