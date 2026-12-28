package main

import (
	"encoding/json"
	"os"
	"strings"
	"testing"

	"markdown-reviewer/internal/reviewstore"
)

// Someone other than the session answers from `mr brief --json` and writes back
// through `mr apply` (#463).

const packetBody = "# 手順\n\n所要時間は 1 時間。\n\n## 保存先\n\n保存先は <未定> & 要確認。\n"

// The server keeps this on top of a file under review; no reader should see it.
const packetHint = "<!-- markdown-reviewer\nCLI(推奨): mr brief\n-->\n\n"

func readPacket(t *testing.T, abs string) briefPacket {
	t.Helper()
	out, err := captureStdout(t, func() error { return cmdBrief([]string{abs, "--json"}) })
	if err != nil {
		t.Fatalf("cmdBrief --json: %v", err)
	}
	var p briefPacket
	if err := json.Unmarshal([]byte(out), &p); err != nil {
		t.Fatalf("not JSON: %v\n%s", err, out)
	}
	return p
}

func applyAnswer(t *testing.T, abs string, in applyInput, flags ...string) (string, error) {
	t.Helper()
	b, err := json.Marshal(in)
	if err != nil {
		t.Fatal(err)
	}
	args := append([]string{abs, writeApplyJSON(t, string(b))}, flags...)
	return captureStdout(t, func() error { return cmdApply(args) })
}

func TestPacket_CarriesAllThatAnsweringNeeds(t *testing.T) {
	abs, _ := setupBrief(t, packetHint+packetBody,
		onText("c-001", "1 時間", "短くないか",
			reviewstore.Reply{Author: "ai", AI: true, Body: "2 時間にしました"},
			reviewstore.Reply{Author: "human", Body: "根拠は？"}),
		onText("c-002", "未定", "返信済み", reviewstore.Reply{Author: "ai", AI: true, Body: "済"}),
		reviewstore.Comment{ID: "c-003", Scope: "global", Author: "human", Body: "全体に長い", Status: reviewstore.StatusOpen},
	)

	p := readPacket(t, abs)
	if p.Document != packetBody {
		t.Errorf("document = %q, want the body without the AI hint", p.Document)
	}
	if p.Path != abs {
		t.Errorf("path = %q, want %q", p.Path, abs)
	}
	if len(p.Comments) != 2 || p.Comments[0].ID != "c-001" || p.Comments[1].ID != "c-003" {
		t.Fatalf("comments = %+v, want only the two waiting for a reply", p.Comments)
	}
	c := p.Comments[0]
	if !strings.Contains(c.Location, "L3") || len(c.Target) != 1 || c.Target[0] != "1 時間" || c.Body != "短くないか" {
		t.Errorf("c-001 = %+v", c)
	}
	want := []packetReply{{From: "ai", Body: "2 時間にしました"}, {From: "human", Body: "根拠は？"}}
	if len(c.Replies) != 2 || c.Replies[0] != want[0] || c.Replies[1] != want[1] {
		t.Errorf("replies = %+v, want %+v", c.Replies, want)
	}
	if g := p.Comments[1]; g.Location != "全体" || len(g.Target) != 0 {
		t.Errorf("c-003 = %+v, want a comment on the whole document", g)
	}
	if p.Answer.BaseSha == "" || len(p.Answer.Replies) != 2 ||
		p.Answer.Replies[0].ID != "c-001" || p.Answer.Replies[1].ID != "c-003" {
		t.Errorf("answer = %+v, want base_sha and one empty reply per comment", p.Answer)
	}
	wantIn(t, p.HowTo, "edits", "replies", "handoffs", "summary", "base_sha")
}

func TestPacket_IsPlainJSONWithoutNullsOrEscapes(t *testing.T) {
	abs, _ := setupBrief(t, packetBody, onText("c-001", "1 時間", "短くないか"))
	out, err := captureStdout(t, func() error { return cmdBrief([]string{abs, "--json"}) })
	if err != nil {
		t.Fatal(err)
	}
	wantIn(t, out, "<未定> & 要確認", `"handoffs": []`, `"edits": []`)
	wantNotIn(t, out, "null", `\u003c`)
}

func TestPacket_NothingToAnswer(t *testing.T) {
	abs, _ := setupBrief(t, packetBody)
	p := readPacket(t, abs)
	if p.Comments == nil || len(p.Comments) != 0 || len(p.Answer.Replies) != 0 {
		t.Errorf("packet = %+v, want an empty list", p)
	}
}

// The untouched template must not post empty replies.
func TestPacket_AnswerIsRefusedUntilFilledIn(t *testing.T) {
	abs, _ := setupBrief(t, packetHint+packetBody, onText("c-001", "1 時間", "短くないか"))
	in := readPacket(t, abs).Answer
	if _, err := applyAnswer(t, abs, in); err == nil || !strings.Contains(err.Error(), "body が空") {
		t.Fatalf("err = %v, want the empty body refused", err)
	}
	in.Replies[0].Body = "2 時間にしました"
	in.Edits = []applyEdit{edit("1 時間", "2 時間", "c-001")}
	if _, err := applyAnswer(t, abs, in); err != nil {
		t.Fatalf("filled in: %v", err)
	}
	if got, want := readBody(t, abs), packetHint+strings.Replace(packetBody, "1 時間", "2 時間", 1); got != want {
		t.Errorf("body = %q, want %q", got, want)
	}
}

// Smaller models tend to wrap the JSON in a code block.
func TestApply_AcceptsAnAnswerInACodeBlock(t *testing.T) {
	const answer = `{"replies": [{"id": "c-001", "body": "` + "`1 時間`" + ` のままにします"}]}`
	for name, wrapped := range map[string]string{
		"json":        "```json\n" + answer + "\n```\n",
		"no language": "\n```\n" + answer + "\n```",
		"bare":        answer,
	} {
		t.Run(name, func(t *testing.T) {
			abs, rel := setupBrief(t, packetBody, onText("c-001", "1 時間", "短くないか"))
			if _, err := captureStdout(t, func() error { return cmdApply([]string{abs, writeApplyJSON(t, wrapped)}) }); err != nil {
				t.Fatal(err)
			}
			if r := lastReplyOf(t, rel, "c-001"); r.Body != "`1 時間` のままにします" {
				t.Errorf("reply = %q", r.Body)
			}
		})
	}
	for name, broken := range map[string]string{
		"text around the block": "直しました。\n```json\n" + answer + "\n```",
		"block never closed":    "```json\n" + answer,
		"two answers":           "```json\n" + answer + "\n" + answer + "\n```",
	} {
		t.Run(name, func(t *testing.T) {
			abs, _ := setupBrief(t, packetBody, onText("c-001", "1 時間", "短くないか"))
			if _, err := captureStdout(t, func() error { return cmdApply([]string{abs, writeApplyJSON(t, broken)}) }); err == nil {
				t.Error("must be refused rather than half read")
			}
		})
	}
}

func edit(old, replacement string, ids ...string) applyEdit {
	return applyEdit{Old: old, New: &replacement, For: ids}
}

// What the session has read is about the session: neither handing the packet
// out nor the answer coming back may hide the change from it.
func TestApplyBaseSha_LeavesTheEditForTheSessionToSee(t *testing.T) {
	abs, rel := setupBrief(t, packetBody, onText("c-001", "1 時間", "短くないか"))
	runBrief(t, abs) // the session reads once
	before, ok, err := reviewstore.ReadLastRead("works", rel)
	if err != nil || !ok {
		t.Fatalf("ReadLastRead: %v %v", ok, err)
	}

	in := readPacket(t, abs).Answer
	in.Edits = []applyEdit{edit("1 時間", "2 時間", "c-001")}
	in.Replies[0].Body = "2 時間にしました"
	if _, err = applyAnswer(t, abs, in); err != nil {
		t.Fatal(err)
	}
	after, _, err := reviewstore.ReadLastRead("works", rel)
	if err != nil {
		t.Fatal(err)
	}
	if after != before {
		t.Errorf("last_read = %+v, want it unchanged (%+v)", after, before)
	}
	wantIn(t, runBrief(t, abs), "本文が変わっています", "-所要時間は 1 時間。", "+所要時間は 2 時間。")
}

func TestPacket_DoesNotCountAsTheSessionsRead(t *testing.T) {
	abs, _ := setupBrief(t, packetBody, onText("c-001", "1 時間", "短くないか"))
	if err := os.WriteFile(abs, []byte(strings.Replace(packetBody, "未定", "S3", 1)), 0o644); err != nil {
		t.Fatal(err)
	}
	readPacket(t, abs)
	wantIn(t, runBrief(t, abs), "本文が変わっています", "+保存先は <S3> & 要確認。")
}

// The body the answer was written for decides, not what the session last read.
func TestApplyBaseSha_ComparesWithTheBodyHandedOut(t *testing.T) {
	abs, rel := setupBrief(t, packetBody, onText("c-001", "1 時間", "短くないか"))
	runBrief(t, abs)
	save := func(body string) {
		t.Helper()
		if err := os.WriteFile(abs, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	saved := strings.Replace(packetBody, "未定", "S3", 1)
	save(saved) // newer than the session's read, but this is what is handed out
	in := readPacket(t, abs).Answer
	in.Edits = []applyEdit{edit("1 時間", "2 時間", "c-001")}
	in.Replies[0].Body = "2 時間にしました"

	save(saved + "\n追記。\n")
	_, err := applyAnswer(t, abs, in)
	if err == nil || !strings.Contains(err.Error(), "base_sha") {
		t.Fatalf("err = %v, want the stale answer refused", err)
	}
	if got := readBody(t, abs); got != saved+"\n追記。\n" {
		t.Errorf("body changed by a refused answer: %q", got)
	}
	if _, ok, _ := lookupComment(rel, "c-001"); !ok {
		t.Fatal("c-001 is gone")
	}
	if c, _, _ := lookupComment(rel, "c-001"); len(c.Replies) != 0 {
		t.Errorf("replies = %+v, want none", c.Replies)
	}

	save(saved)
	if _, err := applyAnswer(t, abs, in); err != nil {
		t.Errorf("answer for the current body: %v", err)
	}
}

func TestApplyBaseSha_ForceOverridesTheComparison(t *testing.T) {
	abs, _ := setupBrief(t, packetBody, onText("c-001", "1 時間", "短くないか"))
	in := applyInput{BaseSha: "stale", Replies: []applyReply{{ID: "c-001", Body: "確認しました"}}}
	if _, err := applyAnswer(t, abs, in); err == nil {
		t.Fatal("a stale base_sha must be refused without --force")
	}
	if _, err := applyAnswer(t, abs, in, "--force"); err != nil {
		t.Errorf("--force: %v", err)
	}
}

func TestHandoff_StaysWaitingUntilSomeoneAnswers(t *testing.T) {
	abs, rel := setupBrief(t, packetBody,
		onText("c-001", "1 時間", "短くないか"), onText("c-002", "未定", "チケットで確認して"))
	in := readPacket(t, abs).Answer
	in.Edits = []applyEdit{edit("1 時間", "2 時間", "c-001")}
	in.Replies = []applyReply{{ID: "c-001", Body: "2 時間にしました"}}
	in.Handoffs = []applyHandoff{{ID: "c-002", Note: "保存先をチケットで調べる"}}
	in.Summary = "1 件を直し、1 件を引き継ぎました"
	out, err := applyAnswer(t, abs, in)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(out, in.Summary+"\n") {
		t.Errorf("output must start with the summary:\n%s", out)
	}
	wantIn(t, out, "replies 1 件（c-001）", "handoffs 1 件（c-002）", "未返信のコメント: c-002")

	r := lastReplyOf(t, rel, "c-002")
	if !r.Handoff || !r.IsAI() || r.Body != "保存先をチケットで調べる" || r.RevID != "" {
		t.Errorf("handoff = %+v", r)
	}
	if lastReplyOf(t, rel, "c-001").Handoff {
		t.Error("an ordinary reply must not be marked as a handoff")
	}

	// The session is told, and so is the next one to be handed the packet.
	brief := runBrief(t, abs)
	wantIn(t, brief, "対応が要るコメント: 1 件", "引き継ぎ (ai): 保存先をチケットで調べる", "うち 1 件は、別の担当が")
	p := readPacket(t, abs)
	if len(p.Comments) != 1 || p.Comments[0].ID != "c-002" || !p.Comments[0].Replies[0].Handoff {
		t.Errorf("packet = %+v, want c-002 with its handoff marked", p.Comments)
	}

	if _, err := applyAnswer(t, abs, applyInput{Replies: []applyReply{{ID: "c-002", Body: "S3 でした"}}}); err != nil {
		t.Fatal(err)
	}
	wantIn(t, runBrief(t, abs), "対応が要るコメントはありません")
}

// Fixing what one can and handing on the rest is one entry, and the change is
// tied to it like to any reply.
func TestHandoff_CarriesThePartThatWasFixed(t *testing.T) {
	abs, rel := setupBrief(t, packetBody,
		onText("c-001", "1 時間", "短くないか"), onText("c-002", "未定", "S3 にして、チケットにも書いて"))
	in := applyInput{
		Edits:    []applyEdit{edit("<未定>", "S3", "c-002")},
		Replies:  []applyReply{{ID: "c-001", Body: "このままで足ります"}},
		Handoffs: []applyHandoff{{ID: "c-002", Note: "本文は S3 に直した。残り: チケットに書く"}},
	}
	if _, err := applyAnswer(t, abs, in); err != nil {
		t.Fatal(err)
	}
	r := lastReplyOf(t, rel, "c-002")
	if !r.Handoff || r.RevID == "" || linesString(r.EditLines) == "" {
		t.Errorf("handoff = %+v, want the edited lines on it", r)
	}
	if other := lastReplyOf(t, rel, "c-001"); other.RevID != "" {
		t.Errorf("c-001 claims the edit made for c-002: %+v", other)
	}
}

// With one comment and no way to answer it, a handoff is the whole answer.
func TestHandoff_IsEnoughOnItsOwn(t *testing.T) {
	abs, rel := setupBrief(t, packetBody, onText("c-001", "1 時間", "実測を調べて"))
	in := readPacket(t, abs).Answer
	in.Replies = []applyReply{}
	in.Handoffs = []applyHandoff{{ID: "c-001", Note: "実測を調べる"}}
	if _, err := applyAnswer(t, abs, in); err != nil {
		t.Fatal(err)
	}
	if r := lastReplyOf(t, rel, "c-001"); !r.Handoff {
		t.Errorf("reply = %+v, want a handoff", r)
	}
	if got := readBody(t, abs); got != packetBody {
		t.Errorf("body = %q, want it untouched", got)
	}
}

func TestHandoff_RefusesTargetsItCannotReach(t *testing.T) {
	note := func(id, text string) []applyHandoff { return []applyHandoff{{ID: id, Note: text}} }
	reply := []applyReply{{ID: "c-001", Body: "はい"}}
	cases := map[string]struct {
		in   applyInput
		want string
	}{
		"empty note":         {applyInput{Handoffs: note("c-001", " \n")}, "note が空"},
		"unknown comment":    {applyInput{Handoffs: note("c-999", "調べる")}, "がありません"},
		"resolved comment":   {applyInput{Handoffs: note("c-002", "調べる")}, "resolved"},
		"also replied to":    {applyInput{Replies: reply, Handoffs: note("c-001", "調べる")}, "2 つあります"},
		"handed on twice":    {applyInput{Handoffs: append(note("c-001", "a"), note("c-001", "b")...)}, "2 つあります"},
		"nothing but a base": {applyInput{BaseSha: "x", Summary: "何もしない"}, "edits も replies も"},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			abs, rel := setupApplyDoc(t)
			tc.in.Edits = nil
			if len(tc.in.Handoffs) > 0 {
				tc.in.Edits = []applyEdit{edit("Bravo line", "Bravo 2")}
			}
			_, err := applyAnswer(t, abs, tc.in)
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("err = %v, want %q", err, tc.want)
			}
			if got := readBody(t, abs); got != applyBody {
				t.Errorf("body changed by a refused answer: %q", got)
			}
			if c, _, _ := lookupComment(rel, "c-001"); len(c.Replies) != 0 {
				t.Errorf("replies = %+v, want none", c.Replies)
			}
		})
	}
}

// Without the new fields `mr apply` is what it was: the session's own guard
// applies and the write counts as its read.
func TestApplyWithoutBaseSha_StillGuardsAndRecordsTheSession(t *testing.T) {
	abs, rel := setupBrief(t, packetBody, onText("c-001", "1 時間", "短くないか"))
	runBrief(t, abs)
	in := applyInput{Edits: []applyEdit{edit("1 時間", "2 時間")}, Replies: []applyReply{{ID: "c-001", Body: "2 時間にしました"}}}
	out, err := applyAnswer(t, abs, in)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(out, "applied: edits 1 件, replies 1 件（c-001）\n") {
		t.Errorf("output changed:\n%s", out)
	}
	if err := checkWriteGuard("works", rel, abs, false); err != nil {
		t.Errorf("the session's own edit must count as read: %v", err)
	}
	if err := os.WriteFile(abs, []byte(packetBody), 0o644); err != nil {
		t.Fatal(err)
	}
	again := applyInput{Replies: []applyReply{{ID: "c-001", Body: "もう一度"}}}
	if _, err := applyAnswer(t, abs, again); err == nil {
		t.Error("a body changed since the session's read must still be refused")
	}
}
