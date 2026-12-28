package reviewstore

import (
	"strings"
	"testing"
)

func TestRevisions_LargeRevisionStaysReadable(t *testing.T) {
	root, rel := setupSyncStore(t)
	big := "# doc\n\n" + strings.Repeat("a", 9*1024*1024) + "\n"
	if _, _, err := AppendRevision(root, rel, "me", big); err != nil {
		t.Fatalf("append big: %v", err)
	}
	if _, _, err := AppendRevision(root, rel, "me", "# doc\n\nsmall\n"); err != nil {
		t.Fatalf("append after big: %v", err)
	}
	revs, err := ListRevisions(root, rel)
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if len(revs) != 2 {
		t.Fatalf("revisions = %d, want 2", len(revs))
	}
}

func TestSummaries_LargeSummaryStaysReadable(t *testing.T) {
	root, rel := setupSyncStore(t)
	big := strings.Repeat("a", 9*1024*1024)
	for _, s := range []Summary{{ID: "s-1", Text: big}, {ID: "s-2", Text: "small"}} {
		if err := AppendSummary(root, rel, s); err != nil {
			t.Fatalf("append %s: %v", s.ID, err)
		}
	}
	got, err := ReadSummaries(root, rel)
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	if len(got) != 2 || len(got[0].Text) != len(big) {
		t.Fatalf("summaries = %d, want 2 with the large one intact", len(got))
	}
}

func TestEachLine_SkipsBlankAndReadsUnterminatedLastLine(t *testing.T) {
	var got []string
	err := eachLine(strings.NewReader("a\r\n\n  \nb"), func(line []byte) error {
		got = append(got, string(line))
		return nil
	})
	if err != nil || strings.Join(got, ",") != "a,b" {
		t.Fatalf("got %q, err %v; want a,b", got, err)
	}
}
