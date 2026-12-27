package static

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"net/http"
)

const buildStampPath = "build-stamp.json"

// buildStamp is written by frontend/scripts/write-build-stamp.mjs as part of
// the SPA build. It lets the server detect an embedded dist that was built
// from a different git revision than the server binary.
type buildStamp struct {
	GitRevision string `json:"git_revision"`
}

func shortRevision(revision string) string {
	if len(revision) > 7 {
		return revision[:7]
	}
	return revision
}

// validateEmbeddedFS rejects an embedded SPA that was not built from the same
// git revision as the server binary. serverRevision is injected at build time
// by `make build` (and GoReleaser) via -ldflags. Without this, a stale
// internal/static/dist silently serves an old Web UI after a direct
// `go build ./cmd/server`.
func validateEmbeddedFS(fsys fs.FS, serverRevision string) error {
	if serverRevision == "" {
		return fmt.Errorf("このサーバは buildRevision が注入されていない（`make build` を経由していない）。`make build` で作り直してください")
	}
	if _, err := fs.Stat(fsys, "index.html"); err != nil {
		return fmt.Errorf("埋め込みフロントエンドに index.html がありません。`make build` で SPA をビルドしてからサーバをビルドしてください: %w", err)
	}
	data, err := fs.ReadFile(fsys, buildStampPath)
	if err != nil {
		return fmt.Errorf("埋め込みフロントエンドのビルド情報 (%s) がありません。古い dist を embed している可能性があるので `make build` で作り直してください: %w", buildStampPath, err)
	}
	var stamp buildStamp
	if err := json.Unmarshal(data, &stamp); err != nil {
		return fmt.Errorf("埋め込みフロントエンドのビルド情報 (%s) を読めません。`make build` で作り直してください: %w", buildStampPath, err)
	}
	if stamp.GitRevision == "" {
		return fmt.Errorf("埋め込みフロントエンドのビルド情報 (%s) に git_revision がありません。`make build` で作り直してください", buildStampPath)
	}
	if stamp.GitRevision != serverRevision {
		return fmt.Errorf(
			"埋め込みフロントエンドが古い: フロントエンドは %s でビルドされたが、サーバは %s からビルドされている。`make build` で作り直してください",
			shortRevision(stamp.GitRevision), shortRevision(serverRevision),
		)
	}
	return nil
}

// contentSecurityPolicy limits the page to its own scripts and API, so markup
// that slips into the document cannot run code. Inline styles stay allowed:
// MUI, KaTeX and mermaid all set them.
const contentSecurityPolicy = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
	"img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; " +
	"base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

// SPA history routing: any path not present in fsys falls back to index.html
// so client-side routes like /users/42 work on a hard refresh.
func handlerForFS(fsys fs.FS) http.Handler {
	fileServer := http.FileServer(http.FS(fsys))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Security-Policy", contentSecurityPolicy)
		w.Header().Set("X-Frame-Options", "DENY")
		cleaned := r.URL.Path
		if len(cleaned) > 0 && cleaned[0] == '/' {
			cleaned = cleaned[1:]
		}
		if cleaned == "" {
			cleaned = "index.html"
		}
		if _, err := fs.Stat(fsys, cleaned); err != nil {
			r2 := r.Clone(r.Context())
			r2.URL.Path = "/"
			fileServer.ServeHTTP(w, r2)
			return
		}
		fileServer.ServeHTTP(w, r)
	})
}
