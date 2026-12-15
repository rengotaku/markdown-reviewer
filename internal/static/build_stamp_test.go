package static

import (
	"testing"
	"testing/fstest"
)

const testRevision = "24e528a992941fb5e44f539125c10c3ad787648c"

func stampFS(revision string) fstest.MapFS {
	return fstest.MapFS{
		"index.html":       {Data: []byte("<!doctype html><div id=root></div>")},
		"build-stamp.json": {Data: []byte(`{"git_revision":"` + revision + `"}`)},
	}
}

func TestValidateEmbeddedFS(t *testing.T) {
	tests := []struct {
		name           string
		fsys           fstest.MapFS
		serverRevision string
		wantErr        bool
	}{
		{
			name:           "matching revision",
			fsys:           stampFS(testRevision),
			serverRevision: testRevision,
		},
		{
			name:           "stale frontend revision",
			fsys:           stampFS("1111111111111111111111111111111111111111"),
			serverRevision: testRevision,
			wantErr:        true,
		},
		{
			name:           "binary built without make build",
			fsys:           stampFS(testRevision),
			serverRevision: "",
			wantErr:        true,
		},
		{
			name: "missing stamp",
			fsys: fstest.MapFS{
				"index.html": {Data: []byte("<!doctype html>")},
			},
			serverRevision: testRevision,
			wantErr:        true,
		},
		{
			name: "missing index.html",
			fsys: fstest.MapFS{
				"build-stamp.json": {Data: []byte(`{"git_revision":"` + testRevision + `"}`)},
			},
			serverRevision: testRevision,
			wantErr:        true,
		},
		{
			name: "malformed stamp",
			fsys: fstest.MapFS{
				"index.html":       {Data: []byte("<!doctype html>")},
				"build-stamp.json": {Data: []byte("not json")},
			},
			serverRevision: testRevision,
			wantErr:        true,
		},
		{
			name: "empty revision in stamp",
			fsys: fstest.MapFS{
				"index.html":       {Data: []byte("<!doctype html>")},
				"build-stamp.json": {Data: []byte(`{"git_revision":""}`)},
			},
			serverRevision: testRevision,
			wantErr:        true,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := validateEmbeddedFS(tt.fsys, tt.serverRevision)
			if tt.wantErr && err == nil {
				t.Fatal("validateEmbeddedFS() = nil, want error")
			}
			if !tt.wantErr && err != nil {
				t.Fatalf("validateEmbeddedFS() = %v, want nil", err)
			}
		})
	}
}
