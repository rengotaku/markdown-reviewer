package main

import (
	"errors"
	"fmt"
	"strings"

	"markdown-reviewer/internal/reviewstore"
)

// packetVersion is the base_sha of a packet: the sha of the document handed out
// and, per comment, one of its thread, as in "06dc27b075ec c-001:1f3a5b" (#463).
// The threads are in it because a person may add to one while the answer is
// being written; the late answer would then read as a reply to that too.
func packetVersion(document string, waiting []reviewstore.Comment) string {
	parts := []string{reviewstore.ShortSha(document)}
	for _, c := range waiting {
		parts = append(parts, c.ID+":"+threadSha(c))
	}
	return strings.Join(parts, " ")
}

func threadSha(c reviewstore.Comment) string {
	parts := []string{c.Status, c.Body}
	for _, r := range c.Replies {
		parts = append(parts, r.Author, r.Body)
	}
	return reviewstore.ShortSha(strings.Join(parts, "\x00"))[:6]
}

const remakePacket = "（何も書き込んでいません）。mr brief --json で作り直してください"

// checkPacketVersion refuses an answer written for something other than what is
// there now, or that does not deal with each comment of its packet. Comments
// added after the packet are not in base and so are not missed.
func checkPacketVersion(root, rel, base, document string, pending []pendingReply) error {
	fields := strings.Fields(base)
	if len(fields) == 0 {
		return errors.New("base_sha が空です（何も書き込んでいません）。作業票の値をそのまま書いてください")
	}
	if fields[0] != reviewstore.ShortSha(document) {
		return errors.New("作業票を作った後に本文が変わっています" + remakePacket)
	}
	review, err := reviewstore.ReadReview(root, rel)
	if err != nil {
		return err
	}
	now := map[string]string{}
	for _, c := range review.Comments {
		now[c.ID] = threadSha(c)
	}
	answered := map[string]bool{}
	for _, r := range pending {
		answered[r.id] = true
	}
	handedOut := map[string]bool{}
	for _, f := range fields[1:] {
		id, sha, _ := strings.Cut(f, ":")
		handedOut[id] = true
		if now[id] != sha {
			return fmt.Errorf("作業票を作った後にコメント %s が変わっています%s", id, remakePacket)
		}
		if !answered[id] {
			return fmt.Errorf("コメント %s への返答がありません。応えられないときは handoffs に書いてください（何も書き込んでいません）", id)
		}
	}
	for _, r := range pending {
		if !handedOut[r.id] {
			return fmt.Errorf("%s: コメント %q は作業票にありません（何も書き込んでいません）", r.at, r.id)
		}
	}
	return nil
}
