package reviewstore

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
)

// MaxSummaries caps how many AI work summaries summaries.jsonl retains.
const MaxSummaries = 50

const summariesFile = "summaries.jsonl"

// Summary is one summaries.jsonl line: the AI's final reply after a send.
type Summary struct {
	ID          string `json:"id"`
	SentAt      string `json:"sent_at"`
	DoneAt      string `json:"done_at"`
	AgentID     string `json:"agent_id"`
	SessionName string `json:"session_name"`
	Text        string `json:"text"`
}

// ReadSummaries returns the stored summaries, oldest first. A missing file
// yields an empty list.
func ReadSummaries(root, relPath string) ([]Summary, error) {
	dir, err := EntryDir(root, relPath)
	if err != nil {
		return nil, err
	}
	f, err := os.Open(filepath.Join(dir, summariesFile))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, nil
		}
		return nil, fmt.Errorf("reviewstore: open summaries: %w", err)
	}
	defer func() { _ = f.Close() }()
	var out []Summary
	err = eachLine(f, func(line []byte) error {
		var s Summary
		if uerr := json.Unmarshal(line, &s); uerr != nil {
			return fmt.Errorf("reviewstore: parse summaries line: %w", uerr)
		}
		out = append(out, s)
		return nil
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

// AppendSummary adds s to summaries.jsonl, dropping the oldest entries beyond
// MaxSummaries. An entry with the same ID is not added twice.
func AppendSummary(root, relPath string, s Summary) error {
	dir, err := EntryDir(root, relPath)
	if err != nil {
		return err
	}
	existing, err := ReadSummaries(root, relPath)
	if err != nil {
		return err
	}
	for _, e := range existing {
		if e.ID == s.ID {
			return nil
		}
	}
	all := append(existing, s)
	if len(all) > MaxSummaries {
		all = all[len(all)-MaxSummaries:]
	}
	var buf bytes.Buffer
	for _, e := range all {
		line, err := json.Marshal(e)
		if err != nil {
			return fmt.Errorf("reviewstore: marshal summary: %w", err)
		}
		buf.Write(line)
		buf.WriteByte('\n')
	}
	return atomicWrite(filepath.Join(dir, summariesFile), buf.Bytes())
}
