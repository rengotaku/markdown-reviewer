//go:build linux

package ptywrap

import (
	"context"
	"io"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"golang.org/x/sys/unix"
)

// TestPtyWrapHelperProcess is not a test of its own: runClaude starts this
// test binary as a stand-in for claude to verify the pty wiring end to end.
func TestPtyWrapHelperProcess(t *testing.T) {
	if os.Getenv("MR_WRAP_HELPER") != "1" {
		return
	}
	if _, err := makeRaw(int(os.Stdin.Fd())); err != nil {
		os.Exit(3)
	}
	tty, err := os.Readlink("/proc/self/fd/0")
	if err != nil {
		os.Exit(4)
	}
	if err := os.WriteFile(os.Getenv("MR_HELPER_TTY"), []byte(tty), 0600); err != nil {
		os.Exit(5)
	}
	var received []byte
	buf := make([]byte, 1)
	for {
		n, err := os.Stdin.Read(buf)
		if n == 1 {
			received = append(received, buf[0])
			// Written per byte so the test can wait for what has arrived.
			if writeErr := os.WriteFile(os.Getenv("MR_HELPER_RESULT"), received, 0600); writeErr != nil {
				os.Exit(6)
			}
			if buf[0] == '\r' {
				break
			}
		}
		if err != nil {
			break
		}
	}
	os.Exit(0)
}

func TestRunClaudeWiresPtyAndSocket(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("XDG_RUNTIME_DIR", dir)
	t.Setenv("MR_CLAUDE_BIN", os.Args[0])
	t.Setenv("MR_WRAP_HELPER", "1")
	ttyFile := filepath.Join(dir, "tty")
	resultFile := filepath.Join(dir, "result")
	t.Setenv("MR_HELPER_TTY", ttyFile)
	t.Setenv("MR_HELPER_RESULT", resultFile)

	outerMaster, outerSlave, _, err := openPTY()
	require.NoError(t, err)
	defer func() { _ = outerMaster.Close() }()
	defer func() { _ = outerSlave.Close() }()
	go func() { _, _ = io.Copy(io.Discard, outerMaster) }()

	done := make(chan error, 1)
	go func() {
		done <- runClaude(outerSlave, outerSlave, []string{"-test.run=^TestPtyWrapHelperProcess$"})
	}()

	var tty string
	require.Eventually(t, func() bool {
		raw, readErr := os.ReadFile(ttyFile)
		if readErr != nil {
			return false
		}
		tty = string(raw)
		return tty != ""
	}, 5*time.Second, 20*time.Millisecond)

	_, err = outerMaster.Write([]byte("typed:"))
	require.NoError(t, err)
	// Typing and the socket are relayed separately, with no order between
	// them: let the typed part arrive before sending the rest.
	require.Eventually(t, func() bool {
		raw, readErr := os.ReadFile(resultFile)
		return readErr == nil && string(raw) == "typed:"
	}, 5*time.Second, 20*time.Millisecond)

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	text := "mr comments '/work/a.md'"
	require.NoError(t, (Writer{}).WriteText(ctx, tty, text))

	require.Eventually(t, func() bool {
		raw, readErr := os.ReadFile(resultFile)
		return readErr == nil && string(raw) == "typed:"+text+"\r"
	}, 5*time.Second, 20*time.Millisecond)

	select {
	case err := <-done:
		require.NoError(t, err)
	case <-time.After(5 * time.Second):
		t.Fatal("runClaude did not exit")
	}
}

func TestOpenPTYAndWinSize(t *testing.T) {
	master, slave, path, err := openPTY()
	require.NoError(t, err)
	defer func() { _ = master.Close() }()
	defer func() { _ = slave.Close() }()
	require.Contains(t, path, "/dev/pts/")
	require.True(t, isTTY(int(slave.Fd())))
	pipeRead, pipeWrite, err := os.Pipe()
	require.NoError(t, err)
	defer func() { _ = pipeRead.Close() }()
	defer func() { _ = pipeWrite.Close() }()
	require.False(t, isTTY(int(pipeRead.Fd())))

	require.NoError(t, unix.IoctlSetWinsize(int(master.Fd()), unix.TIOCSWINSZ, &unix.Winsize{Row: 24, Col: 80}))
	ws, err := unix.IoctlGetWinsize(int(master.Fd()), unix.TIOCGWINSZ)
	require.NoError(t, err)
	require.Equal(t, uint16(80), ws.Col)
	require.Equal(t, uint16(24), ws.Row)
}

func TestMakeRawRestores(t *testing.T) {
	master, slave, _, err := openPTY()
	require.NoError(t, err)
	defer func() { _ = master.Close() }()
	defer func() { _ = slave.Close() }()
	fd := int(slave.Fd())
	old, err := makeRaw(fd)
	require.NoError(t, err)
	current, err := unix.IoctlGetTermios(fd, unix.TCGETS)
	require.NoError(t, err)
	require.Zero(t, current.Lflag&unix.ICANON)
	require.NoError(t, unix.IoctlSetTermios(fd, unix.TCSETS, old))
	restored, err := unix.IoctlGetTermios(fd, unix.TCGETS)
	require.NoError(t, err)
	require.Equal(t, old, restored)
}
