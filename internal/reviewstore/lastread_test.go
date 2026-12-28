package reviewstore

import "testing"

func TestLastRead_RoundTrip(t *testing.T) {
	withTempStore(t)
	const root, rel = "rooms", "doc.md"
	if err := Ingest(root, rel); err != nil {
		t.Fatalf("Ingest: %v", err)
	}

	if _, ok, err := ReadLastRead(root, rel); err != nil || ok {
		t.Fatalf("ReadLastRead before any record: ok=%v err=%v, want ok=false", ok, err)
	}

	if err := RecordLastRead(root, rel, "abc123", "r-002"); err != nil {
		t.Fatalf("RecordLastRead: %v", err)
	}

	got, ok, err := ReadLastRead(root, rel)
	if err != nil {
		t.Fatalf("ReadLastRead: %v", err)
	}
	if !ok {
		t.Fatal("ReadLastRead: ok = false after RecordLastRead")
	}
	if got.Sha != "abc123" || got.RevID != "r-002" || got.Ts == "" {
		t.Fatalf("LastRead = %+v", got)
	}
}

func TestRecordLastRead_NoopForDraftFile(t *testing.T) {
	withTempStore(t)
	const root, rel = "rooms", "draft.md"
	// Never ingested.
	if err := RecordLastRead(root, rel, "abc123", ""); err != nil {
		t.Fatalf("RecordLastRead on a draft file returned an error: %v", err)
	}
	if _, ok, err := ReadLastRead(root, rel); err != nil || ok {
		t.Fatalf("ReadLastRead after a no-op RecordLastRead: ok=%v err=%v, want ok=false", ok, err)
	}
}

func TestRevisionIDOf(t *testing.T) {
	withTempStore(t)
	const root, rel = "rooms", "doc.md"
	if err := Ingest(root, rel); err != nil {
		t.Fatalf("Ingest: %v", err)
	}
	want := func(body, wantID string) {
		t.Helper()
		if id, err := RevisionIDOf(root, rel, ShortSha(body)); err != nil || id != wantID {
			t.Errorf("RevisionIDOf(%q) = (%q, %v), want %q", body, id, err, wantID)
		}
	}
	want("v1", "")
	for _, body := range []string{"v1", "v2", "v1", "v3"} {
		if _, _, err := AppendRevision(root, rel, "human", body); err != nil {
			t.Fatalf("AppendRevision %s: %v", body, err)
		}
	}
	want("v2", "r-002")
	want("v1", "r-003")
	want("v3", "r-004")
	want("never saved", "r-004")
}

func TestShortSha_MatchesAppendRevision(t *testing.T) {
	withTempStore(t)
	const root, rel = "rooms", "doc.md"
	if err := Ingest(root, rel); err != nil {
		t.Fatalf("Ingest: %v", err)
	}
	rev, created, err := AppendRevision(root, rel, "human", "hello")
	if err != nil || !created {
		t.Fatalf("AppendRevision: created=%v err=%v", created, err)
	}
	if got := ShortSha("hello"); got != rev.Sha {
		t.Fatalf("ShortSha(%q) = %q, want %q (must match what AppendRevision stored)", "hello", got, rev.Sha)
	}
}
