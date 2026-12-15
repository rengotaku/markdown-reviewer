//go:build !dev

package static

import (
	"embed"
	"io/fs"
	"net/http"
)

//go:embed all:dist
var embedded embed.FS

// buildRevision is the git revision of the server binary, injected by
// `make build` (and GoReleaser) via -ldflags. Empty means the binary was
// built without the Makefile, which Validate treats as an error.
var buildRevision string

func Handler() http.Handler {
	sub, err := fs.Sub(embedded, "dist")
	if err != nil {
		panic(err)
	}
	return handlerForFS(sub)
}

// Validate checks that the embedded SPA was built from the same git revision
// as this server binary. Call it before starting the server in production
// builds.
func Validate() error {
	sub, err := fs.Sub(embedded, "dist")
	if err != nil {
		return err
	}
	return validateEmbeddedFS(sub, buildRevision)
}
