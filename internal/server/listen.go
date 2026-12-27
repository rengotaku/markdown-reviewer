package server

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"syscall"
)

// listen opens the sockets the server accepts on. With an empty host it binds
// both loopback addresses, because "localhost" resolves to ::1 first on macOS
// and to 127.0.0.1 elsewhere. A machine without IPv6 loopback still works.
func listen(ctx context.Context, host, port string) ([]net.Listener, error) {
	var lc net.ListenConfig
	if host != "" {
		ln, err := lc.Listen(ctx, "tcp", net.JoinHostPort(host, port))
		if err != nil {
			return nil, fmt.Errorf("listen: %w", err)
		}
		return []net.Listener{ln}, nil
	}

	v4, err := lc.Listen(ctx, "tcp4", net.JoinHostPort("127.0.0.1", port))
	if err != nil {
		return nil, fmt.Errorf("listen: %w", err)
	}
	// PORT=0 picks a free port for the first listener; reuse it for the second.
	_, bound, err := net.SplitHostPort(v4.Addr().String())
	if err != nil {
		_ = v4.Close()
		return nil, fmt.Errorf("listen: %w", err)
	}
	v6, err := lc.Listen(ctx, "tcp6", net.JoinHostPort("::1", bound))
	if errors.Is(err, syscall.EADDRINUSE) {
		// Another process owns ::1:port. Serving on IPv4 alone would send
		// "localhost" clients that prefer IPv6 to that process instead.
		_ = v4.Close()
		return nil, fmt.Errorf("listen: %w", err)
	}
	if err != nil {
		slog.Warn("IPv6 loopback unavailable, serving on 127.0.0.1 only", "err", err)
		return []net.Listener{v4}, nil
	}
	return []net.Listener{v4, v6}, nil
}

// serveAll serves srv on every listener and returns once all of them stop. If
// one fails, the others are closed too, so the process never keeps running on
// half of its addresses.
func serveAll(srv *http.Server, listeners []net.Listener) error {
	errs := make(chan error, len(listeners))
	for _, ln := range listeners {
		go func() { errs <- srv.Serve(ln) }()
	}
	var first error
	for range listeners {
		if err := <-errs; err != nil && !errors.Is(err, http.ErrServerClosed) && first == nil {
			first = err
			_ = srv.Close()
		}
	}
	return first
}

// guardLoopbackHost rejects requests whose Host header is not a loopback name
// while the server is loopback-only. A web page can point its own domain at
// 127.0.0.1 (DNS rebinding); the browser then treats it as same-origin, and
// the Host header is the only thing that gives it away.
func guardLoopbackHost(host string, next http.Handler) http.Handler {
	if host != "" && !isLoopback(host) {
		return next
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !isLoopback(hostname(r.Host)) {
			http.Error(w, "this server only accepts requests to localhost", http.StatusForbidden)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func hostname(hostport string) string {
	if h, _, err := net.SplitHostPort(hostport); err == nil {
		return h
	}
	return strings.Trim(hostport, "[]")
}

func isLoopback(host string) bool {
	if strings.EqualFold(strings.TrimSuffix(host, "."), "localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}
