package main

import (
	"fmt"
	"slices"
	"strings"

	"markdown-reviewer/internal/reviewstore"
)

// span is the half-open byte range an edit's replacement text occupies in the
// content. It is empty (start == end) for a deletion.
type span struct{ start, end int }

// shiftSpans carries the spans of earlier edits through one more replacement
// of content[at:at+oldLen] by newLen bytes. A span the replacement overlaps
// grows to cover the replacement: the earlier edit's text is part of it now.
func shiftSpans(spans []span, at, oldLen, newLen int) {
	delta := newLen - oldLen
	for i, s := range spans {
		switch {
		case s.end <= at:
			// Before the replacement: unmoved.
		case s.start >= at+oldLen:
			spans[i] = span{s.start + delta, s.end + delta}
		default:
			spans[i] = span{min(s.start, at), max(s.end, at+oldLen) + delta}
		}
	}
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

// editLinesFor returns the lines of the revision body (1-based, inclusive)
// that the edits answering comment id produced, in document order. A deletion
// yields the line that now sits where the text was.
func editLinesFor(id, updated string, edits []applyEdit, spans []span) [][2]int {
	body := reviewstore.StripAIHint(updated)
	offset := len(updated) - len(body)
	lineAt := func(pos int) int {
		pos = min(max(pos-offset, 0), len(body))
		return strings.Count(body[:pos], "\n") + 1
	}
	var out [][2]int
	for i, e := range edits {
		if len(e.For) > 0 && !slices.Contains(e.For, id) {
			continue
		}
		first := lineAt(spans[i].start)
		last := first
		if spans[i].end > spans[i].start {
			// The last byte, not the one after it: text ending in a newline
			// must not claim the untouched line below.
			last = lineAt(spans[i].end - 1)
		}
		out = append(out, [2]int{first, last})
	}
	slices.SortFunc(out, func(a, b [2]int) int { return a[0] - b[0] })
	return out
}
