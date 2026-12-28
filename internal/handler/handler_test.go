package handler_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"markdown-reviewer/internal/files"
	"markdown-reviewer/internal/handler"
)

func init() {
	gin.SetMode(gin.TestMode)
}

func setupTestHandler(t *testing.T) *handler.Handler {
	t.Helper()
	return handler.NewHandler(nil, nil)
}

func serve(h *handler.Handler, req *http.Request) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	h.Routes(http.NotFoundHandler()).ServeHTTP(rec, req)
	return rec
}

func TestHandler_Health(t *testing.T) {
	h := setupTestHandler(t)

	rec := serve(h, httptest.NewRequest(http.MethodGet, "/health", nil))
	require.Equal(t, http.StatusOK, rec.Code)

	var resp map[string]string
	require.NoError(t, json.NewDecoder(rec.Body).Decode(&resp))
	assert.Equal(t, "ok", resp["status"])
}

func TestConfig_NoResolver(t *testing.T) {
	t.Parallel()
	h := setupTestHandler(t)

	rec := serve(h, httptest.NewRequest(http.MethodGet, "/api/config", nil))
	require.Equal(t, http.StatusOK, rec.Code)

	var resp configResponse
	require.NoError(t, json.NewDecoder(rec.Body).Decode(&resp))
	assert.Equal(t, "", resp.ReviewRootName)
	assert.Equal(t, "", resp.ReviewRoot)
	assert.Empty(t, resp.ReviewRoots)
}

func TestConfig_WithResolver(t *testing.T) {
	t.Parallel()
	h, root := setupFilesHandler(t)

	rec := serve(h, httptest.NewRequest(http.MethodGet, "/api/config", nil))
	require.Equal(t, http.StatusOK, rec.Code)

	var resp configResponse
	require.NoError(t, json.NewDecoder(rec.Body).Decode(&resp))
	// setupFilesHandler now configures a single root named "default". The
	// legacy fields must still surface so older clients keep working.
	assert.Equal(t, "default", resp.ReviewRootName)
	assert.Equal(t, root, resp.ReviewRoot)
	assert.True(t, strings.HasPrefix(resp.ReviewRoot, "/"))
	require.Len(t, resp.ReviewRoots, 1)
	assert.Equal(t, "default", resp.ReviewRoots[0].Name)
	assert.Equal(t, root, resp.ReviewRoots[0].Path)
}

func TestConfig_MultipleRoots(t *testing.T) {
	t.Parallel()
	a := t.TempDir()
	a, err := filepath.EvalSymlinks(a)
	require.NoError(t, err)
	b := t.TempDir()
	b, err = filepath.EvalSymlinks(b)
	require.NoError(t, err)

	roots, err := files.NewRoots([]files.RootSpec{
		{Name: "works", Path: a},
		{Name: "rooms", Path: b},
	})
	require.NoError(t, err)
	h := handler.NewHandler(roots, nil)

	rec := serve(h, httptest.NewRequest(http.MethodGet, "/api/config", nil))
	require.Equal(t, http.StatusOK, rec.Code)

	var resp configResponse
	require.NoError(t, json.NewDecoder(rec.Body).Decode(&resp))

	// Legacy fields default to the first declared root.
	assert.Equal(t, "works", resp.ReviewRootName)
	assert.Equal(t, a, resp.ReviewRoot)

	require.Len(t, resp.ReviewRoots, 2)
	assert.Equal(t, "works", resp.ReviewRoots[0].Name)
	assert.Equal(t, a, resp.ReviewRoots[0].Path)
	assert.Equal(t, "rooms", resp.ReviewRoots[1].Name)
	assert.Equal(t, b, resp.ReviewRoots[1].Path)
}

// configResponse mirrors the JSON shape of GET /api/config and is kept local
// to the test so the production type doesn't have to be exported just for
// decoding convenience.
type configResponse struct {
	ReviewRootName string                   `json:"review_root_name"`
	ReviewRoot     string                   `json:"review_root"`
	ReviewRoots    []handler.ReviewRootJSON `json:"review_roots"`
}

func TestHandler_StaticFallback(t *testing.T) {
	h := setupTestHandler(t)

	stubBody := "stub-spa-content"
	stubHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(stubBody))
	})

	req := httptest.NewRequest(http.MethodGet, "/some/spa/route", nil)
	rec := httptest.NewRecorder()
	h.Routes(stubHandler).ServeHTTP(rec, req)

	require.Equal(t, http.StatusOK, rec.Code)
	assert.Equal(t, stubBody, rec.Body.String())
}
