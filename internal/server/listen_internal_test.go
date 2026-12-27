package server

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"syscall"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

func TestListen_DefaultIsLoopbackOnly(t *testing.T) {
	listeners, err := listen(context.Background(), "", "0")
	require.NoError(t, err)
	require.NotEmpty(t, listeners)
	for _, ln := range listeners {
		defer func() { _ = ln.Close() }()
		addr, ok := ln.Addr().(*net.TCPAddr)
		require.True(t, ok)
		require.True(t, addr.IP.IsLoopback(), "listening on %s", addr)
	}
}

func TestListen_ExplicitHost(t *testing.T) {
	listeners, err := listen(context.Background(), "0.0.0.0", "0")
	require.NoError(t, err)
	require.Len(t, listeners, 1)
	defer func() { _ = listeners[0].Close() }()
	addr, ok := listeners[0].Addr().(*net.TCPAddr)
	require.True(t, ok)
	require.True(t, addr.IP.IsUnspecified())
}

func TestListen_PortInUse(t *testing.T) {
	taken, err := net.Listen("tcp4", "127.0.0.1:0")
	require.NoError(t, err)
	defer func() { _ = taken.Close() }()
	_, port, err := net.SplitHostPort(taken.Addr().String())
	require.NoError(t, err)

	_, err = listen(context.Background(), "", port)
	require.Error(t, err)
	_, err = listen(context.Background(), "127.0.0.1", port)
	require.Error(t, err)
}

func TestListen_IPv6PortInUse(t *testing.T) {
	taken, err := net.Listen("tcp6", "[::1]:0")
	if err != nil {
		t.Skip("no IPv6 loopback")
	}
	defer func() { _ = taken.Close() }()
	_, port, err := net.SplitHostPort(taken.Addr().String())
	require.NoError(t, err)

	_, err = listen(context.Background(), "", port)
	require.ErrorIs(t, err, syscall.EADDRINUSE)

	// The IPv4 socket opened first must have been released.
	v4, err := net.Listen("tcp4", net.JoinHostPort("127.0.0.1", port))
	require.NoError(t, err)
	require.NoError(t, v4.Close())
}

func TestServeAll_StopsEveryListenerWhenOneFails(t *testing.T) {
	listeners, err := listen(context.Background(), "", "0")
	require.NoError(t, err)
	srv := &http.Server{ReadHeaderTimeout: time.Second}
	done := make(chan error, 1)
	go func() { done <- serveAll(srv, listeners) }()
	require.NoError(t, listeners[0].Close())
	select {
	case err := <-done:
		require.Error(t, err)
	case <-time.After(5 * time.Second):
		t.Fatal("serveAll did not return")
	}
}

func TestGuardLoopbackHost(t *testing.T) {
	ok := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) })
	cases := []struct {
		name, listenHost, requestHost string
		want                          int
	}{
		{"localhost", "", "localhost:15174", http.StatusOK},
		{"localhost without port", "", "localhost", http.StatusOK},
		{"IPv4 loopback", "", "127.0.0.1:15174", http.StatusOK},
		{"IPv6 loopback", "", "[::1]:15174", http.StatusOK},
		{"IPv6 loopback without port", "", "[::1]", http.StatusOK},
		{"rebound domain", "", "attacker.example:15174", http.StatusForbidden},
		{"loopback as a prefix", "", "127.0.0.1.attacker.example", http.StatusForbidden},
		{"localhost as a prefix", "", "localhost.attacker.example", http.StatusForbidden},
		{"LAN address", "", "192.168.0.2:15174", http.StatusForbidden},
		{"empty", "", "", http.StatusForbidden},
		{"explicit loopback host", "127.0.0.1", "attacker.example", http.StatusForbidden},
		{"opted in to other hosts", "0.0.0.0", "my-machine:15174", http.StatusOK},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodGet, "/", nil)
			r.Host = tc.requestHost
			w := httptest.NewRecorder()
			guardLoopbackHost(tc.listenHost, ok).ServeHTTP(w, r)
			require.Equal(t, tc.want, w.Code)
		})
	}
}
