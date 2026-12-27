package handler_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestCORS_RefusesOtherSites(t *testing.T) {
	h, _ := setupFilesHandler(t)
	h.SetAllowedOrigins([]string{"http://localhost:5174"})
	cases := []struct {
		name, method, origin string
		want                 int
	}{
		{"no origin (CLI)", http.MethodGet, "", http.StatusOK},
		{"same host", http.MethodGet, "http://localhost:15174", http.StatusOK},
		{"same host, other port", http.MethodGet, "http://localhost:3000", http.StatusForbidden},
		{"same host, other port, write", http.MethodPost, "http://localhost:3000", http.StatusForbidden},
		{"same host, default port", http.MethodGet, "http://localhost", http.StatusForbidden},
		{"listed origin", http.MethodGet, "http://localhost:5174", http.StatusOK},
		{"other site", http.MethodGet, "https://unrelated.example", http.StatusForbidden},
		{"other site, write", http.MethodPost, "https://unrelated.example", http.StatusForbidden},
		{"other site, preflight", http.MethodOptions, "https://unrelated.example", http.StatusForbidden},
		{"opaque origin", http.MethodGet, "null", http.StatusForbidden},
		{"localhost as a prefix", http.MethodGet, "http://localhost.unrelated.example", http.StatusForbidden},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest(tc.method, "http://localhost:15174/api/config", nil)
			if tc.origin != "" {
				r.Header.Set("Origin", tc.origin)
			}
			w := serve(h, r)
			require.Equal(t, tc.want, w.Code)
			if tc.want == http.StatusForbidden {
				require.Empty(t, w.Header().Get("Access-Control-Allow-Origin"))
			}
		})
	}
}
