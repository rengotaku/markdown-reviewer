package main

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"unicode/utf8"

	"markdown-reviewer/internal/reviewstore"
)

const briefBody = "# 設計\n\n導入の文。\n\n## 認証\n\n`token` は **1 時間**で切れる。\n\n更新は手動。\n\n## 保存\n\n保存先は未定。\n"

// setupBrief puts body under review with last_read recorded and adds comments.
func setupBrief(t *testing.T, body string, comments ...reviewstore.Comment) (abs, rel string) {
	t.Helper()
	root := withRoots(t)
	t.Setenv("REVIEWER_CONFIG_DIR", t.TempDir())
	rel = setupDoc(t, root, body)
	for _, c := range comments {
		if _, err := reviewstore.AddComment("works", rel, c); err != nil {
			t.Fatalf("AddComment %s: %v", c.ID, err)
		}
	}
	return filepath.Join(root, rel), rel
}

// onText is an open comment by a person on snippet, which must be unique.
func onText(id, snippet, body string, replies ...reviewstore.Reply) reviewstore.Comment {
	return reviewstore.Comment{
		ID: id, Scope: "inline", Author: "human", Body: body, Status: reviewstore.StatusOpen,
		Anchor: &reviewstore.Anchor{Snippet: snippet}, Replies: replies,
	}
}

func runBrief(t *testing.T, abs string) string {
	t.Helper()
	out, err := captureStdout(t, func() error { return cmdBrief([]string{abs}) })
	if err != nil {
		t.Fatalf("cmdBrief: %v", err)
	}
	return out
}

func wantIn(t *testing.T, out string, subs ...string) {
	t.Helper()
	for _, s := range subs {
		if !strings.Contains(out, s) {
			t.Errorf("output lacks %q:\n%s", s, out)
		}
	}
}

func wantNotIn(t *testing.T, out string, subs ...string) {
	t.Helper()
	for _, s := range subs {
		if strings.Contains(out, s) {
			t.Errorf("output must not contain %q:\n%s", s, out)
		}
	}
}

func TestBrief_ListsOnlyCommentsWaitingForAReply(t *testing.T) {
	ai := reviewstore.Reply{Author: "opus", AI: true, Body: "AI の返信"}
	resolved := onText("c-004", "導入の文", "解決済みの指摘")
	resolved.Status = reviewstore.StatusResolved
	byAI := onText("c-005", "保存先", "AI が付けたメモ")
	byAI.AI = true
	abs, _ := setupBrief(t, briefBody,
		onText("c-001", "1 時間", "短くないか"),
		onText("c-002", "更新は手動", "返信済みの指摘", ai),
		onText("c-003", "保存先", "最初の指摘", ai, reviewstore.Reply{Author: "human", Body: "まだ足りない"}),
		resolved, byAI,
	)

	out := runBrief(t, abs)
	wantIn(t, out, "対応が要るコメント: 2 件", "c-001", "短くないか", "c-003", "最初の指摘", "AI の返信", "まだ足りない",
		"人の確認待ち 2 件", "解決済み 1 件")
	wantNotIn(t, out, "返信済みの指摘", "解決済みの指摘", "AI が付けたメモ")
}

func TestBrief_ShowsTheSectionOnceInRawMarkdown(t *testing.T) {
	abs, _ := setupBrief(t, briefBody, onText("c-001", "1 時間", "短くないか"), onText("c-002", "更新は手動", "自動にして"))
	out := runBrief(t, abs)
	if n := strings.Count(out, "`token` は **1 時間**で切れる。"); n != 1 {
		t.Errorf("the shared section appears %d times, want once with its markup:\n%s", n, out)
	}
	wantIn(t, out, "L5-9（c-001, c-002）")
	wantNotIn(t, out, "導入の文", "保存先は未定", "省略")
}

func TestBrief_CommentOnAHeadingQuotesItsSubsections(t *testing.T) {
	abs, _ := setupBrief(t, "## 手順\n\n### 準備\n\n一つ目。\n\n### 実行\n\n二つ目。\n\n## 結果\n\n三つ目。\n", onText("c-001", "手順", "順番を逆に"))
	out := runBrief(t, abs)
	wantIn(t, out, "一つ目。", "二つ目。")
	wantNotIn(t, out, "三つ目。")
}

func TestBrief_LongSectionIsCutAroundTheComment(t *testing.T) {
	var b strings.Builder
	b.WriteString("## 長い節\n\n")
	for i := 1; i <= 100; i++ {
		fmt.Fprintf(&b, "- 項目%03d %s\n", i, strings.Repeat("あ", 40))
	}
	abs, _ := setupBrief(t, b.String(), onText("c-001", "項目050", "直して"))
	out := runBrief(t, abs)
	wantIn(t, out, "- 項目049", "- 項目050", "- 項目051", "L1-102 の節の一部")
	wantNotIn(t, out, "- 項目001", "- 項目100")
}

func TestBrief_FenceOutlastsFencesInTheText(t *testing.T) {
	abs, _ := setupBrief(t, "## 図\n\n説明の文。\n\n```mermaid\ngraph TD\n```\n", onText("c-001", "説明の文", "図を直して"))
	wantIn(t, runBrief(t, abs), "````markdown\n## 図\n", "```mermaid\ngraph TD\n```\n````\n")
}

func TestBrief_ShowsWhatChangedSinceTheLastReadOnce(t *testing.T) {
	abs, rel := setupBrief(t, briefBody, onText("c-001", "1 時間", "短くないか"))
	if err := os.WriteFile(abs, []byte(strings.Replace(briefBody, "未定。", "S3。", 1)), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := checkWriteGuard("works", rel, abs, false); err == nil {
		t.Fatal("the guard must block before the change is read")
	}

	out := runBrief(t, abs)
	wantIn(t, out, "本文が変わっています", "-保存先は未定。", "+保存先はS3。")
	wantNotIn(t, out, "mr diff")
	if err := checkWriteGuard("works", rel, abs, false); err != nil {
		t.Errorf("guard after brief = %v, want nil", err)
	}
	wantNotIn(t, runBrief(t, abs), "本文が変わっています")
}

func TestBrief_LongDiffIsReplacedByAWorkingCommand(t *testing.T) {
	abs, _ := setupBrief(t, briefBody, onText("c-001", "1 時間", "短くないか"))
	added := strings.Repeat("追記した長い段落です。\n\n", 400)
	if err := os.WriteFile(abs, []byte(briefBody+added), 0o644); err != nil {
		t.Fatal(err)
	}
	out := runBrief(t, abs)
	wantNotIn(t, out, "+追記した長い段落です。")
	if got := runPrintedDiff(t, out); !strings.Contains(got, "+追記した長い段落です。") {
		t.Errorf("the printed command does not show the change: %q", got)
	}
}

func TestBrief_NothingToAnswer(t *testing.T) {
	done := onText("c-001", "1 時間", "短くないか", reviewstore.Reply{AI: true, Body: "直しました"})
	abs, _ := setupBrief(t, briefBody, done)
	out := runBrief(t, abs)
	wantIn(t, out, "対応が要るコメントはありません", "人の確認待ち 1 件")
	wantNotIn(t, out, "短くないか", "mr apply")
}

// The template is what a model copies, so `mr apply` has to accept it once it
// is filled in and refuse it as long as it is not.
func TestBrief_TemplateIsValidOnlyWhenFilledIn(t *testing.T) {
	abs, rel := setupBrief(t, briefBody, onText("c-001", "1 時間", "短くないか"), onText("c-002", "保存先", "決めて"))
	out := runBrief(t, abs)
	m := regexp.MustCompile(`(?s)mr apply '([^']+)' <<'EOF'\n(.*?)\nEOF\n`).FindStringSubmatch(out)
	if m == nil {
		t.Fatalf("no template in:\n%s", out)
	}
	if m[1] != abs {
		t.Errorf("template path = %q, want %q", m[1], abs)
	}
	noEdits := regexp.MustCompile(`"edits": \[.*\]`).ReplaceAllString(m[2], `"edits": []`)
	for name, in := range map[string]string{"as it is": m[2], "with only the edits removed": noEdits} {
		if err := cmdApply([]string{m[1], writeApplyJSON(t, in)}); err == nil {
			t.Errorf("the template sent %s must be refused: %s", name, in)
		}
	}
	if got := readBody(t, abs); got != briefBody {
		t.Fatalf("body changed to %q", got)
	}

	filled := strings.Replace(m[2], `"old": "", "new": ""`, `"old": "**1 時間**", "new": "**8 時間**"`, 1)
	filled = strings.ReplaceAll(filled, `"body": ""`, `"body": "直しました"`)
	if err := cmdApply([]string{m[1], writeApplyJSON(t, filled)}); err != nil {
		t.Fatalf("cmdApply with the filled template: %v", err)
	}
	for _, id := range []string{"c-001", "c-002"} {
		if c, _, _ := lookupComment(rel, id); len(c.Replies) != 1 {
			t.Errorf("%s replies = %+v, want 1", id, c.Replies)
		}
	}
}

// Past 10,000 characters only the first 2KB of a hook's output reach the
// model, which hid the newest comments of long reviews (#458). The hook adds a
// line of its own, so the brief has to stay well below that.
func TestBrief_StaysWithinTheHookLimit(t *testing.T) {
	var body strings.Builder
	comments := make([]reviewstore.Comment, 0, 12)
	for i := 1; i <= 12; i++ {
		fmt.Fprintf(&body, "## 節%02d\n\n目印%02d %s\n\n", i, i, strings.Repeat("い", 1300))
		comments = append(comments, onText(fmt.Sprintf("c-%03d", i), fmt.Sprintf("目印%02d", i), "直して"))
	}
	for name, commentLen := range map[string]int{"short comments": 0, "long comments": 400} {
		t.Run(name, func(t *testing.T) {
			long := make([]reviewstore.Comment, len(comments))
			for i, c := range comments {
				c.Body += strings.Repeat("う", commentLen)
				long[i] = c
			}
			abs, _ := setupBrief(t, body.String(), long...)
			out := runBrief(t, abs)
			if n := utf8.RuneCountInString(out); n > 9500 {
				t.Errorf("brief is %d characters, want at most 9500", n)
			}
			wantIn(t, out, "c-012", `"id": "c-012"`, "載せきれなかった", "目印01 い", strings.Repeat("う", commentLen))
			wantNotIn(t, out, "目印12 い")
		})
	}
}

// Comments too many for one output come up in turns: replying takes a comment
// off the list, so running `mr brief` again shows the next ones.
func TestBrief_TooManyCommentsComeUpInTurns(t *testing.T) {
	const total = 100
	var body strings.Builder
	comments := make([]reviewstore.Comment, total)
	for i := range comments {
		mark := fmt.Sprintf("目印%03d %s", i+1, strings.Repeat("い", 40))
		fmt.Fprintf(&body, "## 節%03d\n\n%s\n\n", i+1, mark)
		comments[i] = onText(fmt.Sprintf("c-%03d", i+1), mark, strings.Repeat("う", 60))
	}
	abs, rel := setupBrief(t, body.String(), comments...)
	idRe := regexp.MustCompile(`"id": "(c-\d+)"`)
	seen := 0
	for turn := 1; seen < total; turn++ {
		out := runBrief(t, abs)
		if n := utf8.RuneCountInString(out); n > 9800 {
			t.Fatalf("turn %d is %d characters, want at most 9800", turn, n)
		}
		ids := idRe.FindAllStringSubmatch(out, -1)
		if len(ids) == 0 {
			t.Fatalf("turn %d offers no comment to answer", turn)
		}
		rest := total - seen - len(ids)
		notice := fmt.Sprintf("残りの %d 件は、返信した後に mr brief をもう一度実行すると出る", rest)
		if got := strings.Contains(string([]rune(out)[:300]), notice); got != (rest > 0) {
			t.Errorf("turn %d: notice near the top = %v with %d left", turn, got, rest)
		}
		for _, id := range ids {
			seen++
			if want := fmt.Sprintf("c-%03d", seen); id[1] != want || !strings.Contains(out, "## "+want+" ") {
				t.Fatalf("turn %d: got %s, want %s listed and in the reply command", turn, id[1], want)
			}
			if _, err := reviewstore.AddReply("works", rel, id[1], reviewstore.Reply{Author: "ai", AI: true, Body: "直しました"}); err != nil {
				t.Fatal(err)
			}
		}
	}
}

// A brief nobody received must not count as read, or the change it reported
// would never come up again.
func TestBrief_FailedOutputLeavesTheChangeUnread(t *testing.T) {
	abs, _ := setupBrief(t, briefBody, onText("c-001", "更新は手動。", "自動にして"))
	runBrief(t, abs)
	if err := os.WriteFile(abs, []byte(briefBody+"\n追記した行。\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	readOnly, err := os.Open(os.DevNull)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = readOnly.Close() }()
	stdout := os.Stdout
	os.Stdout = readOnly
	err = cmdBrief([]string{abs})
	os.Stdout = stdout
	if err == nil {
		t.Error("a failed write must be reported")
	}
	wantIn(t, runBrief(t, abs), "本文が変わっています", "+追記した行。")
}

// A save from the screen can land after the body was read and before the read
// is recorded. The next brief has to show it.
func TestBrief_ShowsASaveThatLandedDuringTheRead(t *testing.T) {
	abs, rel := setupBrief(t, briefBody, onText("c-001", "更新は手動。", "自動にして"))
	saved := briefBody + "\n画面で足した行。\n"
	if err := os.WriteFile(abs, []byte(saved), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, _, err := reviewstore.AppendRevision("works", rel, "human", saved); err != nil {
		t.Fatal(err)
	}
	if err := recordLastRead("works", rel, briefBody); err != nil {
		t.Fatal(err)
	}
	wantIn(t, runBrief(t, abs), "本文が変わっています", "+画面で足した行。")
}

func TestBrief_CommentsWithoutALine(t *testing.T) {
	abs, _ := setupBrief(t, briefBody,
		reviewstore.Comment{ID: "c-001", Scope: "global", Body: "全体を短く", Status: reviewstore.StatusOpen},
		onText("c-002", "本文に無い文", "これは残して"))
	out := runBrief(t, abs)
	wantIn(t, out, "全体を短く", "orphan", "本文に無い文", "これは残して", `"id": "c-001"`)
	wantNotIn(t, out, "コメントが付いた箇所の本文")
}

func TestBrief_QuotesThePath(t *testing.T) {
	wantIn(t, briefHowTo("/work/it's.md", []string{"c-001"}), `mr apply '/work/it'"'"'s.md' <<'EOF'`)
}

func TestBrief_Usage(t *testing.T) {
	if err := cmdBrief(nil); err == nil || !strings.Contains(err.Error(), "mr brief <path>") {
		t.Errorf("err = %v, want the usage", err)
	}
}

// runPrintedDiff runs the `mr diff` command found in out, as a reader would.
func runPrintedDiff(t *testing.T, out string) string {
	t.Helper()
	m := regexp.MustCompile(`mr diff '([^']+)' --since (r-\d+)`).FindStringSubmatch(out)
	if m == nil {
		t.Fatalf("no diff command in:\n%s", out)
	}
	got, err := captureStdout(t, func() error { return cmdDiff([]string{m[1], "--since", m[2]}) })
	if err != nil {
		t.Fatalf("mr diff: %v", err)
	}
	return got
}
