package main

import (
	"encoding/json"
	"os"

	"markdown-reviewer/internal/reviewstore"
)

// briefPacket is what `mr brief --json` prints: all that someone without tools
// or the session's history needs to answer the comments, and the reply for
// `mr apply` to fill in (#463). A program reads it rather than a hook, so it
// carries the whole document and has no size limit.
type briefPacket struct { //nolint:govet // the field order is the order a model reads them in, the answer last
	HowTo    string          `json:"how_to"`
	Path     string          `json:"path"`
	Document string          `json:"document"`
	Comments []packetComment `json:"comments"`
	Answer   applyInput      `json:"answer"`
}

type packetComment struct {
	ID       string        `json:"id"`
	Location string        `json:"location"`
	Target   []string      `json:"target"`
	Body     string        `json:"body"`
	Replies  []packetReply `json:"replies"`
}

type packetReply struct {
	From    string `json:"from"` // "human" or "ai"
	Body    string `json:"body"`
	Handoff bool   `json:"handoff,omitempty"`
}

const packetHowTo = `あなたは Markdown 文書のレビューコメントに対応する担当です。渡されるのは、本文（document）、対応が要るコメント（comments）と、別に添えられていれば背景だけで、道具は使えません。返答の JSON は、そのまま文書に反映され、返信として投稿されます。

コメントごとに、直す・答える・引き継ぐのどれか 1 つを選びます。迷ったら、直すか答えるを選びます。
- 直す: 本文を直して応える。edits に置換を書き、replies に何をどう直したかを書く
- 答える: 質問・相談に、本文と背景にある情報で、replies に答える。答えた結果、本文も直すべきなら直す
- 引き継ぐ: 元の担当（道具と会話の経緯を持つ）に渡す。handoffs に、調べること・することを具体的に書く

引き継ぐのは、次のどれかのときだけです。
- 応えるのに必要な事実が本文と背景に無く、他のファイル・チケット・Slack・Web・実行結果を見ないと分からない
- 文書の外の作業を頼まれている（チケットや issue の作成、コメント投稿、別ファイルの作成や修正、調査の実行）
- 「今後も」「次から」のように、以後の作業のやり方を変えるよう求めている

一部だけ自分でできるときは、できる分を本文で直してから引き継ぎます。note に、直したことと残っていることを書きます。

引き継がない場合:
- 意図が 2 通りに読める → もっとも自然な読みで対応し、返信の最初に「〜と読んで直しました」と書く。違えば人が次のコメントで返す
- 言い回し・構成・削除・移動の指示 → 本文だけで直せる

書く前の確認:
- コメントに問いや指示が複数あれば、全部に応えたか
- 置換後の文を前後とつなげて読み、日本語として成り立つか。同じ語が続いていないか
- 同じ指摘が当てはまる箇所が本文のほかの所（表・見出し・まとめ）に無いか。あれば edits に入れる
- 返信に「直した」と書いた所が、すべて edits にあるか
- 本文と背景に無いことを、事実として書いていないか。人が「はず」「多分」と書いたことは、断定に変えない

形式:
- 返すのは、answer の中身を埋めた JSON 1 つだけ。base_sha・edits・replies・handoffs・summary の 5 項目を持ち、{ で始めて } で終える。how_to や document、answer という項目名、説明の文、コードブロックの囲みは付けない
- base_sha は、渡された値をそのまま書く
- すべてのコメントの id を、replies か handoffs のどちらかに 1 回ずつ入れる。引き継ぐコメントは replies から外す
- edits: {"old": "…", "new": "…", "for": ["c-001"]} の配列。old は、本文からそのまま写した、本文中に 1 回しか現れない文字列。new は置換後の文字列（削除なら空文字）。for は、その修正で応えたコメントの id。直さなければ空の配列
- replies: body は、結論を先に、3 文以内で書く
- handoffs: {"id": "c-001", "note": "…"} の配列。無ければ空の配列
- summary: 何件を直し、答え、引き継いだかを 1 文で書く
`

// printPacket writes the packet for the comments waiting for a reply. It does
// not touch last_read: the reader is someone else, and the session must still
// see in its next `mr brief` whatever they change.
func printPacket(abs, content string, comments []reviewstore.Comment) error {
	document := reviewstore.StripAIHint(content)
	waiting := waitingComments(comments)
	base := packetVersion(document, waiting)
	p := briefPacket{
		HowTo:    packetHowTo,
		Path:     abs,
		Document: document,
		Comments: []packetComment{},
		Answer: applyInput{
			BaseSha:  &base,
			Edits:    []applyEdit{},
			Replies:  []applyReply{},
			Handoffs: []applyHandoff{},
		},
	}
	for _, c := range waiting {
		pc := packetComment{
			ID:       c.ID,
			Location: reviewstore.CommentLocation(document, c), // lines of what is handed out, without the hint
			Target:   []string{},
			Body:     c.Body,
			Replies:  []packetReply{},
		}
		for _, s := range reviewstore.Snippets(c) {
			if s != "" {
				pc.Target = append(pc.Target, s)
			}
		}
		for _, r := range c.Replies {
			from := "human"
			if r.IsAI() {
				from = "ai"
			}
			pc.Replies = append(pc.Replies, packetReply{From: from, Body: r.Body, Handoff: r.Handoff})
		}
		p.Comments = append(p.Comments, pc)
		p.Answer.Replies = append(p.Answer.Replies, applyReply{ID: c.ID})
	}
	enc := json.NewEncoder(os.Stdout)
	enc.SetEscapeHTML(false) // the document is Markdown: keep <, > and & readable
	enc.SetIndent("", "  ")
	return enc.Encode(p)
}
