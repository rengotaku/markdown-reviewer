package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"slices"
	"strings"
	"time"

	"markdown-reviewer/internal/agent"
	"markdown-reviewer/internal/files"
	"markdown-reviewer/internal/reviewstore"
)

// applyInput is the JSON `mr apply` reads: body edits and replies that the
// caller wants landed together (#345). Responding to a review used to take
// one tool call per Edit plus one per `mr reply`, and every call resends the
// AI session's whole context — so collapsing them into one command is what
// actually cuts the cost, not shrinking any single output.
//
// BaseSha, Handoffs and Summary come from someone other than the session: they
// answer from `mr brief --json` and cannot look anything up (#463). BaseSha is
// the packetVersion they were given, Handoffs the comments they could not answer.
type applyInput struct { //nolint:govet // the field order is the order `mr brief --json` has a model write them in
	BaseSha  *string        `json:"base_sha,omitempty"`
	Edits    []applyEdit    `json:"edits"`
	Replies  []applyReply   `json:"replies"`
	Handoffs []applyHandoff `json:"handoffs"`
	Summary  string         `json:"summary"`
}

// New is a pointer so a missing or null "new" is rejected instead of being
// read as "" and silently deleting the matched text; an explicit "" still
// deletes.
//
// For names the comments the edit answers, so each reply can show its own
// changes only (#453); see validateEditTargets for when it may be left out.
type applyEdit struct {
	New *string  `json:"new"`
	Old string   `json:"old"`
	For []string `json:"for"`
}

type applyReply struct {
	ID   string `json:"id"`
	Body string `json:"body"`
}

type applyHandoff struct {
	ID   string `json:"id"`
	Note string `json:"note"`
}

// pendingReply is one reply to write: an applyReply, or an applyHandoff whose
// note becomes the body.
type pendingReply struct {
	at      string // where it came from, for error messages
	field   string // the input field holding body
	id      string
	body    string
	handoff bool
}

func (in applyInput) pendingReplies() []pendingReply {
	out := make([]pendingReply, 0, len(in.Replies)+len(in.Handoffs))
	for i, r := range in.Replies {
		out = append(out, pendingReply{at: fmt.Sprintf("replies[%d]", i), field: "body", id: r.ID, body: r.Body})
	}
	for i, h := range in.Handoffs {
		out = append(out, pendingReply{at: fmt.Sprintf("handoffs[%d]", i), field: "note", id: h.ID, body: h.Note, handoff: true})
	}
	return out
}

const applyUsage = "usage: mr apply <path> [<json-file>|-] [--author NAME] [--force]"

// applyFields explains the input JSON, here and under the template that
// `mr brief` prints.
const applyFields = `- old: 本文からそのまま写した、本文に 1 回だけ現れる文字列
- new: 置き換えた後の文字列。消すなら ""
- for: その修正で応えたコメントの ID。1 か所で複数のコメントに応えたら並べる
- 本文を直さないときは edits を [] にする。後で返すコメントは replies から外す
- 1 つでも合わなければ何も書き込まれない。エラーを読んで直し、もう一度送る
`

const applyHelp = applyUsage + `

本文の修正と返信を 1 回で反映する。入力の JSON は、ファイルか標準入力から読む。

mr apply '/path/to/doc.md' <<'EOF'
{"edits": [{"old": "置換前の文字列", "new": "置換後の文字列", "for": ["c-001"]}],
 "replies": [{"id": "c-001", "body": "返信の本文"}]}
EOF

` + applyFields + `- for は、返信が 2 件以上なら必須。replies にある ID だけを書ける
- 1 つのコメントへの返信は 1 つにまとめる。解決済みのコメントには返せない
- 文字列の中の改行は \n と書く
- 前回読んだ後に本文が変わっていると止まる。mr brief で読み直す（意図して無視するときだけ --force）

mr brief --json を渡した別の担当の返答には、次の欄も入る（自分で対応するときは書かない）。

- base_sha: 作業票の版。作業票の値をそのまま書く。作った後に本文か、渡したコメントが変わっていると止まる。渡したコメントへの返答が欠けていても止まる
- handoffs: 応えられないコメント。{"id": "c-002", "note": "調べること・すること"} の形で書く。返信済みには数えず、次の mr brief にまた出る
- summary: 対応のまとめ。結果の先頭に出す
`

// cmdApply implements `mr apply <path> [<json-file>|-] [--author NAME] [--force]`.
//
// Everything is validated before anything is written: every edit must match
// exactly once (the same rule as an editor's exact-string replace), and every
// reply must target an existing, unresolved comment. Only then is the body
// written (comments re-anchored first, as the server's write path does),
// followed by the replies and a fresh last_read — so a follow-up `mr reply`
// does not trip the drift guard on the AI's own edit.
func cmdApply(args []string) error {
	pos, flags := parseArgs(args)
	if flags["help"] != "" || slices.Contains(pos, "-h") {
		fmt.Print(applyHelp)
		return nil
	}
	if len(pos) < 1 || len(pos) > 2 {
		return errors.New(applyUsage)
	}
	src := "-"
	if len(pos) == 2 {
		src = pos[1]
	}
	in, err := readApplyInput(src)
	if err != nil {
		return err
	}

	root, rel, abs, err := resolveRegistered(pos[0])
	if err != nil {
		return err
	}
	// Read the body before the guard checks it: any save landing after this
	// read changes the file's sha, so the compare-and-swap write below
	// refuses it instead of editing a body nobody reviewed.
	raw, err := os.ReadFile(abs)
	if err != nil {
		return err
	}
	force := flags["force"] != ""
	document := reviewstore.StripAIHint(string(raw))
	pending := in.pendingReplies()
	if in.BaseSha == nil {
		err = checkWriteGuard(root, rel, abs, force)
	} else if !force {
		err = checkPacketVersion(root, rel, *in.BaseSha, document, pending)
	}
	if err != nil {
		return err
	}
	author := flags["author"]
	if author == "" {
		author = "ai"
	}

	// Only below the hint, which is not in what was handed out: a phrase the
	// two share must not make old ambiguous, nor the hint be what it finds.
	edited, placed, err := applyEdits(document, in.Edits)
	if err != nil {
		return err
	}
	updated := string(raw[:len(raw)-len(document)]) + edited
	if err := validateReplyTargets(root, rel, pending); err != nil {
		return err
	}
	if err := validateEditTargets(in.Edits, pending); err != nil {
		return err
	}

	revID := ""
	if updated != string(raw) {
		id, err := writeAppliedBody(root, rel, abs, raw, updated, author)
		if err != nil {
			return err
		}
		revID = id
	}

	date := time.Now().Format("2006-01-02")
	for _, r := range pending {
		reply := reviewstore.Reply{Author: author, AI: true, Date: date, Body: r.body, Handoff: r.handoff}
		// A reply none of the edits answer did not change the body, even if
		// another reply of the same call did.
		if lines := editLinesFor(r.id, document, edited, in.Edits, placed); revID != "" && len(lines) > 0 {
			reply.RevID = revID
			reply.EditLines = lines
		}
		if _, err := reviewstore.AddReply(root, rel, r.id, reply); err != nil {
			return fmt.Errorf("本文は反映済みですが、%s への返信で失敗しました: %w", r.id, err)
		}
	}
	// With a BaseSha the writer is not the one last_read is about: leaving it
	// alone is what shows the session these edits in its next `mr brief`.
	if in.BaseSha == nil {
		recordLastReadWarn(root, rel, updated)
	}

	if s := strings.TrimSpace(in.Summary); s != "" {
		fmt.Println(s)
	}
	handedOn := ""
	if n := len(in.Handoffs); n > 0 {
		ids := make([]string, n)
		for i, h := range in.Handoffs {
			ids[i] = h.ID
		}
		handedOn = fmt.Sprintf(", handoffs %d 件（%s）", n, strings.Join(ids, ", "))
	}
	fmt.Printf("applied: edits %d 件, replies %d 件%s%s\n", len(in.Edits), len(in.Replies), replyIDs(in.Replies), handedOn)
	fmt.Print(changedLines(updated, placed))
	review, rerr := reviewstore.ReadReview(root, rel)
	if rerr != nil {
		fmt.Fprintln(os.Stderr, "mr: warning: 未返信のコメントを調べられません: "+rerr.Error())
		return nil
	}
	left := "なし"
	if waiting := waitingComments(review.Comments); len(waiting) > 0 {
		ids := make([]string, len(waiting))
		for i, c := range waiting {
			ids[i] = c.ID
		}
		left = strings.Join(ids, ", ")
	}
	fmt.Println("未返信のコメント: " + left)
	return nil
}

// changedLines shows where each edit landed and how it reads in place, so the
// caller does not have to open the file to check.
func changedLines(updated string, placed []placedEdit) string {
	var b strings.Builder
	for i := range placed {
		before, after := editSpans(placed, i)
		if before.start == before.end && after.start == after.end {
			continue // old and new were the same
		}
		b.WriteString("  " + changedLine(updated, after) + "\n")
	}
	if b.Len() == 0 {
		return ""
	}
	return "直した行:\n" + b.String()
}

// changedLine is the first line of s with a little of what comes before it.
func changedLine(updated string, s span) string {
	lineAt := func(pos int) int { return strings.Count(updated[:pos], "\n") + 1 }
	if s.start == s.end {
		return fmt.Sprintf("L%d（削除）", lineAt(s.start))
	}
	text := updated[s.start:s.end]
	if trimmed := strings.TrimLeft(text, " \t\r\n"); trimmed != "" {
		s.start += len(text) - len(trimmed)
	}
	before := []rune(updated[strings.LastIndex(updated[:s.start], "\n")+1 : s.start])
	if n := len(before); n > 30 {
		before = append([]rune("…"), before[n-30:]...)
	}
	line, _, _ := strings.Cut(updated[s.start:], "\n")
	after := []rune(line)
	if len(after) > 70 {
		after = append(after[:70:70], '…')
	}
	return lineSpan([2]int{lineAt(s.start), lineAt(s.end - 1)}) + ": " + string(before) + string(after)
}

// readApplyInput decodes the JSON from a file, or stdin when src is "-".
// Unknown fields are rejected so a typo such as "reply" for "replies" fails
// loudly instead of silently applying nothing.
func readApplyInput(src string) (applyInput, error) {
	var r io.Reader = os.Stdin
	if src != "-" {
		f, err := os.Open(src)
		if err != nil {
			return applyInput{}, err
		}
		defer func() { _ = f.Close() }()
		r = f
	}
	data, err := io.ReadAll(r)
	if err != nil {
		return applyInput{}, err
	}
	dec := json.NewDecoder(bytes.NewReader(unfence(data)))
	dec.DisallowUnknownFields()
	var in applyInput
	if err := dec.Decode(&in); err != nil {
		return applyInput{}, fmt.Errorf("apply の入力 JSON を読めません（書式は mr apply --help）: %w", err)
	}
	// A second value or trailing garbage would otherwise be dropped, losing
	// whatever edits or replies it carried.
	if err := dec.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return applyInput{}, errors.New("apply の入力 JSON の後ろに余分なデータがあります。JSON は 1 つにまとめてください")
	}
	if len(in.Edits) == 0 && len(in.Replies) == 0 && len(in.Handoffs) == 0 {
		return applyInput{}, errors.New("apply の入力に edits も replies もありません")
	}
	// Taken for the session's own, the answer would count as its read and hide
	// the edits from it. A null base_sha decodes to nil like a missing one.
	if in.BaseSha == nil && (in.Handoffs != nil || in.Summary != "" || bytes.Contains(data, []byte(`"base_sha"`))) {
		return applyInput{}, errors.New("base_sha がありません（何も書き込んでいません）。handoffs と summary は作業票への返答で使うもので、作業票の base_sha をそのまま書く必要があります")
	}
	return in, nil
}

// unfence drops the code block smaller models put around their JSON when only
// told to return JSON: Haiku did in 30 of 40 answers until how_to ruled it out
// (#463). JSON never starts with a backquote, so nothing valid is touched.
func unfence(data []byte) []byte {
	const fence = "```"
	s := bytes.TrimSpace(data)
	body, open := bytes.CutPrefix(s, []byte(fence))
	body, closed := bytes.CutSuffix(body, []byte(fence))
	_, body, line := bytes.Cut(body, []byte("\n")) // the rest of the opening line is the language
	if !open || !closed || !line {
		return data
	}
	return body
}

// applyEdits replaces each edit's Old with New in order. Old must occur
// exactly once in the content as it stands at that step; zero or several
// matches abort the whole apply. The second result says what each edit
// replaced at its own step, index for index (see editSpans).
func applyEdits(content string, edits []applyEdit) (string, []placedEdit, error) {
	placed := make([]placedEdit, 0, len(edits))
	for i, e := range edits {
		if e.Old == "" {
			return "", nil, fmt.Errorf("edits[%d]: old が空です", i)
		}
		if e.New == nil {
			return "", nil, fmt.Errorf("edits[%d]: new がありません。削除するなら \"\" を指定してください（何も書き込んでいません）", i)
		}
		at := strings.Index(content, e.Old)
		if at < 0 {
			return "", nil, fmt.Errorf("edits[%d]: old が本文に見つかりません（何も書き込んでいません）", i)
		}
		// Search again from the next byte, not past the match, so overlapping
		// occurrences ("aaa" in "aaaaa") count as ambiguous too.
		if strings.Contains(content[at+1:], e.Old) {
			return "", nil, fmt.Errorf("edits[%d]: old が本文に 2 回以上現れます。前後を含めて一意にしてください（何も書き込んでいません）", i)
		}
		placed = append(placed, placeEdit(at, e.Old, *e.New))
		content = content[:at] + *e.New + content[at+len(e.Old):]
	}
	return content, placed, nil
}

// validateReplyTargets checks every id to reply to or hand on exists, is still
// open and appears once, so a bad id is reported before the body is touched.
func validateReplyTargets(root, rel string, pending []pendingReply) error {
	if len(pending) == 0 {
		return nil
	}
	review, err := reviewstore.ReadReview(root, rel)
	if err != nil {
		return err
	}
	status := map[string]string{}
	for _, c := range review.Comments {
		status[c.ID] = c.Status
	}
	seen := map[string]bool{}
	for _, r := range pending {
		if strings.TrimSpace(r.body) == "" {
			return fmt.Errorf("%s: %s が空です（何も書き込んでいません）", r.at, r.field)
		}
		st, ok := status[r.id]
		if !ok {
			return fmt.Errorf("%s: コメント %q がありません（何も書き込んでいません）", r.at, r.id)
		}
		if st == reviewstore.StatusResolved {
			return fmt.Errorf("%s: コメント %s は resolved です。mr reopen してから返信してください（何も書き込んでいません）", r.at, r.id)
		}
		if seen[r.id] {
			return fmt.Errorf("%s: コメント %s への返信が 2 つあります。1 つにまとめてください（何も書き込んでいません）", r.at, r.id)
		}
		seen[r.id] = true
	}
	return nil
}

// writeAppliedBody re-anchors comments, writes the new body only if the file
// is still what we read, and records the result as a revision. Re-anchoring
// before the write mirrors handler.WriteFile; if the compare-and-swap write
// loses a race, review.json is rolled back the same way `mr restore` does.
func writeAppliedBody(root, rel, abs string, raw []byte, updated, author string) (string, error) {
	if _, serr := reviewstore.SyncExternalEdit(root, rel, string(raw)); serr != nil {
		fmt.Fprintln(os.Stderr, "mr: warning: external-edit sync failed: "+serr.Error())
	}
	// SyncExternalEdit skips a body matching the app-write marker (a Web UI
	// save), so snapshot the pre-edit body explicitly: without it `mr
	// restore` could not reach a human edit that apply overwrites. No
	// recovery point, no write.
	if _, _, err := reviewstore.AppendRevision(root, rel, "external", reviewstore.StripAIHint(string(raw))); err != nil {
		return "", fmt.Errorf("修正前の本文を履歴に残せないため、何も書き込んでいません: %w", err)
	}
	reviewPath, before, beforeExisted, err := snapshotReviewJSON(root, rel)
	if err != nil {
		return "", err
	}
	if _, err = reviewstore.ReanchorOnSave(root, rel, string(raw), updated); err != nil {
		return "", err
	}
	_, after, afterExisted, err := snapshotReviewJSON(root, rel)
	if err != nil {
		return "", err
	}
	if err = writeIfUnchangedSince(abs, files.Sha256Hex(raw), []byte(updated)); err != nil {
		if rerr := restoreReviewJSON(reviewPath, before, beforeExisted, after, afterExisted); rerr != nil {
			fmt.Fprintln(os.Stderr, "mr: warning: "+rerr.Error())
		}
		return "", fmt.Errorf("%s が書き込み中に変更されました。何も書き込んでいません。mr brief %s で読み直してから再実行してください: %w", rel, agent.ShellQuote(abs), err)
	}
	rev, recorded, err := reviewstore.AppendRevision(root, rel, author, reviewstore.StripAIHint(updated))
	if err != nil {
		fmt.Fprintln(os.Stderr, "mr: warning: recording revision failed: "+err.Error())
	}
	revID := ""
	if recorded {
		revID = rev.ID
	}
	if err = reviewstore.RecordAppWrite(root, rel, updated); err != nil {
		fmt.Fprintln(os.Stderr, "mr: warning: recording app write failed: "+err.Error())
	}
	return revID, nil
}

func replyIDs(replies []applyReply) string {
	if len(replies) == 0 {
		return ""
	}
	ids := make([]string, len(replies))
	for i, r := range replies {
		ids[i] = r.ID
	}
	return "（" + strings.Join(ids, ", ") + "）"
}
