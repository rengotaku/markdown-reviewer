package main

import (
	"cmp"
	"fmt"
	"slices"
	"strings"

	"markdown-reviewer/internal/reviewstore"
)

// span is a half-open byte range; empty (start == end) for no text.
type span struct{ start, end int }

// placedEdit is one replacement as it was carried out: content[at:at+oldLen]
// became newLen bytes, in the content as it stood at that step. Lines the old
// and new text share at either end are left out — an edit quotes them to make
// `old` unique, it does not change them.
type placedEdit struct{ at, oldLen, newLen int }

func placeEdit(at int, oldText, newText string) placedEdit {
	a, b := strings.SplitAfter(oldText, "\n"), strings.SplitAfter(newText, "\n")
	for len(a) > 0 && len(b) > 0 && a[0] == b[0] {
		at += len(a[0])
		a, b = a[1:], b[1:]
	}
	for len(a) > 0 && len(b) > 0 && a[len(a)-1] == b[len(b)-1] {
		a, b = a[:len(a)-1], b[:len(b)-1]
	}
	return placedEdit{at, len(strings.Join(a, "")), len(strings.Join(b, ""))}
}

// carry moves s through one replacement of [at, at+from) by `to` bytes. A span
// the replacement overlaps grows to cover all of it.
func (s span) carry(at, from, to int) span {
	delta := to - from
	switch {
	case s.end <= at:
		return s
	case s.start >= at+from:
		return span{s.start + delta, s.end + delta}
	default:
		return span{min(s.start, at), max(s.end, at+from) + delta}
	}
}

// editSpans returns where edit i sits in the original content and in the final
// one: back through the edits before it, forward through the ones after.
func editSpans(placed []placedEdit, i int) (before, after span) {
	p := placed[i]
	before, after = span{p.at, p.at + p.oldLen}, span{p.at, p.at + p.newLen}
	for k := i - 1; k >= 0; k-- {
		before = before.carry(placed[k].at, placed[k].newLen, placed[k].oldLen)
	}
	for _, q := range placed[i+1:] {
		after = after.carry(q.at, q.oldLen, q.newLen)
	}
	return before, after
}

// validateEditTargets checks which comment each edit answers (#453). With one
// reply there is nothing to tell apart, so "for" may be left out; with several,
// an edit without it would leave every reply claiming every change.
func validateEditTargets(edits []applyEdit, replies []applyReply) error {
	ids := map[string]bool{}
	for _, r := range replies {
		ids[r.ID] = true
	}
	for i, e := range edits {
		if len(e.For) == 0 && len(ids) > 1 {
			return fmt.Errorf("edits[%d]: for がありません。返信が 2 件以上あるときは、どのコメントへの修正かを \"for\": [\"c-001\"] の形で書いてください（何も書き込んでいません）", i)
		}
		for _, id := range e.For {
			if !ids[id] {
				return fmt.Errorf("edits[%d]: for の %q が replies にありません（何も書き込んでいません）", i, id)
			}
		}
	}
	return nil
}

// lineRange converts a byte span of content into 1-based inclusive lines of
// the body below the AI hint; nil for an empty span.
func lineRange(content string, s span) *[2]int {
	if s.start >= s.end {
		return nil
	}
	body := reviewstore.StripAIHint(content)
	offset := len(content) - len(body)
	lineAt := func(pos int) int {
		pos = min(max(pos-offset, 0), len(body))
		return strings.Count(body[:pos], "\n") + 1
	}
	// The last byte, not the one after it: text ending in a newline must not
	// claim the untouched line below.
	return &[2]int{lineAt(s.start), lineAt(s.end - 1)}
}

// editLinesFor returns the lines changed by the edits answering comment id, in
// document order. An edit that changed nothing yields no entry.
func editLinesFor(id, original, updated string, edits []applyEdit, placed []placedEdit) []reviewstore.EditLines {
	var out []reviewstore.EditLines
	for i, e := range edits {
		if len(e.For) > 0 && !slices.Contains(e.For, id) {
			continue
		}
		before, after := editSpans(placed, i)
		lines := reviewstore.EditLines{Old: lineRange(original, before), New: lineRange(updated, after)}
		if lines.Old != nil || lines.New != nil {
			out = append(out, lines)
		}
	}
	first := func(l reviewstore.EditLines) int {
		if l.New != nil {
			return l.New[0]
		}
		return l.Old[0]
	}
	slices.SortStableFunc(out, func(a, b reviewstore.EditLines) int { return cmp.Compare(first(a), first(b)) })
	return out
}
