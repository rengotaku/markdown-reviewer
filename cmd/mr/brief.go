package main

import (
	"cmp"
	"fmt"
	"os"
	"slices"
	"strings"
	"unicode/utf8"

	"markdown-reviewer/internal/agent"
	"markdown-reviewer/internal/reviewstore"
)

// Sizes in characters. Claude Code keeps only the first 2KB of a hook's output
// once it passes 10,000 characters, which is how the newest comments of long
// reviews went unseen (#458). briefLimit stays below that, with room for the
// hook's own line. Comments are never shortened: the quoted text gives way to
// them, and comments past briefListLimit wait for the next `mr brief`. What is
// left between the two limits holds the list of places that did not fit.
const (
	briefLimit        = 9000
	briefListLimit    = 8500
	briefDiffLimit    = 2000
	briefTextLimit    = 6000
	briefSectionLimit = 1500
)

// cmdBrief implements `mr brief <path> [--json]`: what it takes to answer the comments
// waiting for a reply, in one read (#458). `mr comments` lists every comment
// ever made, so its output keeps growing with those already dealt with, and
// answering still took more calls to read the text, the diff and the input
// format of `mr apply` — each of which resends the session's whole context.
func cmdBrief(args []string) error {
	pos, flags := parseArgs(args)
	if len(pos) != 1 {
		return fmt.Errorf("usage: mr brief <path> [--json]")
	}
	root, rel, abs, content, comments, err := readForReview(pos[0])
	if err != nil {
		return err
	}
	if flags["json"] != "" {
		return printPacket(abs, content, comments)
	}
	var banner strings.Builder
	printDriftBanner(&banner, root, rel, abs, comments, content, briefDiffLimit)
	// Only a brief that got out counts as read: one that did not must report
	// the same change next time.
	if _, err = fmt.Fprint(os.Stdout, renderBrief(rel, abs, content, banner.String(), comments)); err != nil {
		return err
	}
	recordLastReadWarn(root, rel, content)
	return nil
}

func renderBrief(rel, abs, content, banner string, comments []reviewstore.Comment) string {
	waiting := waitingComments(comments)
	resolved := 0
	for _, c := range comments {
		if c.Status == reviewstore.StatusResolved {
			resolved++
		}
	}
	others := fmt.Sprintf("人の確認待ち %d 件・解決済み %d 件", len(comments)-len(waiting)-resolved, resolved)

	var b strings.Builder
	fmt.Fprintf(&b, "# レビュー対応: %s\n\n", rel)
	if len(waiting) == 0 {
		fmt.Fprintf(&b, "対応が要るコメントはありません（%s）。\n", others)
	} else {
		fmt.Fprintf(&b, "対応が要るコメント: %d 件（ほかに%s。こちらは mr comments で見られる）\n", len(waiting), others)
	}
	if n := handedOn(waiting); n > 0 {
		fmt.Fprintf(&b, "うち %d 件は、別の担当が応えられずに引き継いだもの。「引き継ぎ」に書いてあることを調べるか済ませてから返信する。\n", n)
	}
	listed, ids := briefComments(content, abs, waiting, briefListLimit-utf8.RuneCountInString(b.String()+banner))
	if rest := len(waiting) - len(ids); rest > 0 {
		fmt.Fprintf(&b, "長くなるため、初めの %d 件だけを載せた。残りの %d 件は、返信した後に mr brief をもう一度実行すると出る。\n", len(ids), rest)
	}
	if banner != "" {
		b.WriteString("\n" + banner)
	}
	if len(waiting) == 0 {
		return b.String()
	}
	b.WriteString("\n" + listed)
	howTo := briefHowTo(abs, ids)
	budget := briefLimit - utf8.RuneCountInString(b.String()+howTo)
	b.WriteString(briefText(content, waiting[:len(ids)], min(budget, briefTextLimit)))
	return b.String() + howTo
}

// handedOn counts the comments whose last word is a handoff (#463).
func handedOn(waiting []reviewstore.Comment) int {
	n := 0
	for _, c := range waiting {
		if len(c.Replies) > 0 && c.Replies[len(c.Replies)-1].Handoff {
			n++
		}
	}
	return n
}

// briefComments renders the comments that fit limit together with the reply
// command for them, oldest first. The first one is there whatever its length.
func briefComments(content, abs string, waiting []reviewstore.Comment, limit int) (listed string, ids []string) {
	for _, c := range waiting {
		var b strings.Builder
		b.WriteString(listed)
		renderComment(&b, content, c)
		next := append(slices.Clip(ids), c.ID)
		if len(ids) > 0 && utf8.RuneCountInString(b.String()+briefHowTo(abs, next)) > limit {
			break
		}
		listed, ids = b.String(), next
	}
	return listed, ids
}

// briefText quotes the raw Markdown the comments sit on, so an edit's `old` can
// be copied from it without opening the file. Places past the budget are named
// by their lines instead.
func briefText(content string, comments []reviewstore.Comment, budget int) string {
	lines := strings.Split(content, "\n")
	var places []place
	for _, c := range comments {
		for _, a := range reviewstore.AnchorsOf(c) {
			if _, at, ok := reviewstore.ResolveAnchorForDisplay(content, a); ok {
				section := reviewstore.SectionLines(content, at[0])
				places = append(places, place{ids: []string{c.ID}, section: section, shown: clip(lines, section, at, briefSectionLimit)})
			}
		}
	}
	if len(places) == 0 {
		return ""
	}

	var b strings.Builder
	b.WriteString("## コメントが付いた箇所の本文\n\n")
	var left []string
	for _, p := range mergePlaces(places) {
		q := p.quote(lines)
		n := utf8.RuneCountInString(q)
		if n > budget {
			left = append(left, p.label())
			continue
		}
		budget -= n
		b.WriteString(q)
	}
	if len(left) > 0 {
		fmt.Fprintf(&b, "載せきれなかった箇所: %s。ファイルを開いて読む。\n\n", strings.Join(left, "、"))
	}
	return b.String()
}

// place is the text quoted for one or more comments: shown is the part of
// section that fits briefSectionLimit. Lines are 1-based and inclusive.
type place struct {
	ids            []string
	section, shown [2]int
}

func (p place) label() string {
	return lineSpan(p.shown) + "（" + strings.Join(p.ids, ", ") + "）"
}

func (p place) quote(lines []string) string {
	head := p.label()
	if p.shown != p.section {
		head += ": " + lineSpan(p.section) + " の節の一部"
	}
	return head + "\n\n" + fenced("markdown", strings.Join(lines[p.shown[0]-1:p.shown[1]], "\n")) + "\n"
}

// mergePlaces joins places whose shown lines touch, so text shared by several
// comments is quoted once.
func mergePlaces(places []place) []place {
	slices.SortStableFunc(places, func(a, b place) int { return cmp.Compare(a.shown[0], b.shown[0]) })
	merged := places[:0]
	for _, p := range places {
		if len(merged) == 0 || p.shown[0] > merged[len(merged)-1].shown[1]+1 {
			merged = append(merged, p)
			continue
		}
		m := &merged[len(merged)-1]
		m.shown[1] = max(m.shown[1], p.shown[1])
		m.section = [2]int{min(m.section[0], p.section[0]), max(m.section[1], p.section[1])}
		if !slices.Contains(m.ids, p.ids[0]) {
			m.ids = append(m.ids, p.ids[0])
		}
	}
	return merged
}

// clip narrows section to whole lines around at that fit limit characters. The
// commented lines themselves are always kept.
func clip(lines []string, section, at [2]int, limit int) [2]int {
	size := func(line int) int { return utf8.RuneCountInString(lines[line-1]) + 1 }
	for line := at[0]; line <= at[1]; line++ {
		limit -= size(line)
	}
	for grew := true; grew; {
		grew = false
		if up := at[0] - 1; up >= section[0] && size(up) <= limit {
			at[0], limit, grew = up, limit-size(up), true
		}
		if down := at[1] + 1; down <= section[1] && size(down) <= limit {
			at[1], limit, grew = down, limit-size(down), true
		}
	}
	return at
}

func lineSpan(lines [2]int) string {
	if lines[0] == lines[1] {
		return fmt.Sprintf("L%d", lines[0])
	}
	return fmt.Sprintf("L%d-%d", lines[0], lines[1])
}

// fenced puts text in a code fence longer than any run of backticks inside it,
// so a code block in the document cannot close it early.
func fenced(info, text string) string {
	fence := "```"
	for strings.Contains(text, fence) {
		fence += "`"
	}
	return fence + info + "\n" + strings.TrimRight(text, "\n") + "\n" + fence + "\n"
}

// briefHowTo says how to respond and gives the reply command with the path and
// the comment ids filled in. The strings left empty are ones `mr apply`
// rejects, so a template sent as it is writes nothing.
func briefHowTo(abs string, ids []string) string {
	replies := make([]string, len(ids))
	for i, id := range ids {
		replies[i] = fmt.Sprintf(`{"id": %q, "body": ""}`, id)
	}
	return `## 対応のしかた

- 直す指摘は本文に反映する。意図が 2 通りに読めるときは自然なほうで直し、返信の最初に「〜と読んで直しました」と書く
- 質問には、本文や資料で確かめてから答える。推測で答えない
- 同じ指摘が当てはまる箇所（表・見出し・まとめなど）がほかにもあれば、合わせて直す
- チケットや別のファイルなど、この文書の外の作業を頼まれたら、済ませてから返信する
- 返信には、何をどう直したかを短く書く。コメントは open のまま残す（解決は人が行う）

## 返し方

空の文字列を埋めて、1 回で送る。

` + fenced("bash", "mr apply "+agent.ShellQuote(abs)+` <<'EOF'
{"edits": [{"old": "", "new": "", "for": ["`+ids[0]+`"]}],
 "replies": [`+strings.Join(replies, ",\n             ")+`]}
EOF`) + "\n" + applyFields
}
