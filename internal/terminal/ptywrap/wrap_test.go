package ptywrap

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"markdown-reviewer/internal/terminal"
)

func TestSocketPath(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("XDG_RUNTIME_DIR", dir)
	path, err := SocketPath("/dev/pts/12")
	require.NoError(t, err)
	require.Equal(t, filepath.Join(dir, "markdown-reviewer", "pts-12.sock"), path)

	_, err = SocketPath("pts/12")
	require.Error(t, err)
	_, err = SocketPath("/dev/")
	require.Error(t, err)
}

func TestWriterDeliversTextThenCR(t *testing.T) {
	t.Setenv("XDG_RUNTIME_DIR", t.TempDir())
	ln, err := Listen("/dev/pts/12")
	require.NoError(t, err)
	defer func() { _ = ln.Close() }()

	info, err := os.Stat(filepath.Join(SocketDir(), "pts-12.sock"))
	require.NoError(t, err)
	require.Equal(t, os.FileMode(0600), info.Mode().Perm())

	writes := make(chan []byte, 2)
	go Serve(ln, func(p []byte) error {
		if len(p) == 0 {
			return errors.New("empty write")
		}
		writes <- append([]byte(nil), p...)
		return nil
	}, 50*time.Millisecond)

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	text := "mr comments '/work/a.md'"
	require.NoError(t, (Writer{}).WriteText(ctx, "/dev/pts/12", text))

	first := <-writes
	second := <-writes
	require.Equal(t, text, string(first))
	require.Equal(t, "\r", string(second))
}

func TestWriterReportsWrapperError(t *testing.T) {
	t.Setenv("XDG_RUNTIME_DIR", t.TempDir())
	ln, err := Listen("/dev/pts/13")
	require.NoError(t, err)
	defer func() { _ = ln.Close() }()

	go Serve(ln, func(p []byte) error {
		if string(p) == "\r" {
			return errors.New("write failed")
		}
		return nil
	}, 0)

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	err = (Writer{}).WriteText(ctx, "/dev/pts/13", "command")
	require.ErrorContains(t, err, "write failed")
}

func TestWriterWithoutSocketIsNoTerminal(t *testing.T) {
	t.Setenv("XDG_RUNTIME_DIR", t.TempDir())
	err := (Writer{}).WriteText(context.Background(), "/dev/pts/99", "command")
	require.ErrorIs(t, err, terminal.ErrNoTerminal)
}

func TestListenReplacesStaleSocketFile(t *testing.T) {
	t.Setenv("XDG_RUNTIME_DIR", t.TempDir())
	path, err := SocketPath("/dev/pts/14")
	require.NoError(t, err)
	require.NoError(t, os.MkdirAll(filepath.Dir(path), 0700))
	require.NoError(t, os.WriteFile(path, []byte("stale"), 0600))

	ln, err := Listen("/dev/pts/14")
	require.NoError(t, err)
	require.NoError(t, ln.Close())
}
