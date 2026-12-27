package main

import (
	"fmt"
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
	// Bravo's new lines are shifted by the later edit above it.
	if got, want := linesString(bravo.EditLines), "5-5>7-8"; got != want {
		t.Errorf("c-001 edit_lines = %s, want %s", got, want)
	}
	if got, want := linesString(alpha.EditLines), "3-3>3-5"; got != want {
		t.Errorf("c-003 edit_lines = %s, want %s", got, want)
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
	if got := linesString(lastReplyOf(t, rel, "c-001").EditLines); got != "3-4>" {
		t.Errorf("deletion edit_lines = %s, want the removed lines only", got)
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

// linesString renders edit lines as "old>new", e.g. "3-4>3-3 9-9>".
func linesString(lines []reviewstore.EditLines) string {
	one := func(r *[2]int) string {
		if r == nil {
			return ""
		}
		return fmt.Sprintf("%d-%d", r[0], r[1])
	}
	parts := make([]string, 0, len(lines))
	for _, l := range lines {
		parts = append(parts, one(l.Old)+">"+one(l.New))
	}
	return strings.Join(parts, " ")
}

func TestEditLinesFor(t *testing.T) {
	const hint = "<!-- markdown-reviewer\nhint\n-->\n\n"
	type edit struct{ old, new string }
	for name, tc := range map[string]struct {
		content string
		want    string
		edits   []edit
	}{
		"counts from below the hint":        {hint + "# T\n\nold\n", "3-3>3-3", []edit{{"old", "new"}}},
		"quoted context is not a change":    {"a\n\nb\n\nc\n", "3-3>3-3", []edit{{"a\n\nb\n\nc", "a\n\nB\n\nc"}}},
		"an edit above shifts the new side": {"a\nb\n", ">2-3 2-2>4-4", []edit{{"b", "B"}, {"a\n", "a\nx\ny\n"}}},
		"an edit above keeps the old side":  {"a\nb\n", "1-1> 2-2>1-1", []edit{{"a\n", ""}, {"b", "B"}}},
		"rewriting an earlier edit's text":  {"a\nb\n", "2-2>2-2 2-2>2-2", []edit{{"b", "xyz"}, {"y", "Y"}}},
		"a no-op yields nothing":            {"a\n", "", []edit{{"a", "a"}}},
	} {
		t.Run(name, func(t *testing.T) {
			edits := make([]applyEdit, len(tc.edits))
			for i, e := range tc.edits {
				edits[i] = applyEdit{Old: e.old, New: &e.new}
			}
			updated, placed, err := applyEdits(tc.content, edits)
			if err != nil {
				t.Fatal(err)
			}
			if got := linesString(editLinesFor("c-001", tc.content, updated, edits, placed)); got != tc.want {
				t.Errorf("lines = %q, want %q", got, tc.want)
			}
		})
	}
}
