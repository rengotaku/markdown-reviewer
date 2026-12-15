//go:build linux

package claudeterm

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func writeProcFixture(t *testing.T, state, start, comm, tty string) string {
	t.Helper()
	const pid = 42
	dir := filepath.Join(t.TempDir(), fmt.Sprint(pid))
	require.NoError(t, os.MkdirAll(filepath.Join(dir, "fd"), 0700))
	fields := make([]string, 20)
	for i := range fields {
		fields[i] = "0"
	}
	fields[0] = state
	fields[19] = start
	stat := fmt.Sprintf("%d (claude) %s\n", pid, strings.Join(fields, " "))
	require.NoError(t, os.WriteFile(filepath.Join(dir, "stat"), []byte(stat), 0600))
	require.NoError(t, os.WriteFile(filepath.Join(dir, "comm"), []byte(comm+"\n"), 0600))
	if tty != "" {
		require.NoError(t, os.Symlink(tty, filepath.Join(dir, "fd", "0")))
	}
	return filepath.Dir(dir)
}

func withProcRoot(t *testing.T, root string) {
	t.Helper()
	prev := procRoot
	procRoot = root
	t.Cleanup(func() { procRoot = prev })
}

func TestProcessTTYLinux(t *testing.T) {
	ctx := context.Background()

	t.Run("live claude with pty", func(t *testing.T) {
		root := writeProcFixture(t, "S", "12345", "claude", "/dev/pts/10")
		withProcRoot(t, root)
		tty, alive, err := processTTY(ctx, metadata{PID: 42, ProcStart: "12345"})
		require.NoError(t, err)
		require.True(t, alive)
		require.Equal(t, "/dev/pts/10", tty)
	})

	t.Run("start time mismatch is dead", func(t *testing.T) {
		root := writeProcFixture(t, "S", "99999", "claude", "/dev/pts/10")
		withProcRoot(t, root)
		_, alive, err := processTTY(ctx, metadata{PID: 42, ProcStart: "12345"})
		require.NoError(t, err)
		require.False(t, alive)
	})

	t.Run("zombie is dead", func(t *testing.T) {
		root := writeProcFixture(t, "Z", "12345", "claude", "/dev/pts/10")
		withProcRoot(t, root)
		_, alive, err := processTTY(ctx, metadata{PID: 42, ProcStart: "12345"})
		require.NoError(t, err)
		require.False(t, alive)
	})

	t.Run("missing proc directory is dead", func(t *testing.T) {
		withProcRoot(t, t.TempDir())
		_, alive, err := processTTY(ctx, metadata{PID: 42, ProcStart: "12345"})
		require.NoError(t, err)
		require.False(t, alive)
	})

	t.Run("different comm is dead", func(t *testing.T) {
		root := writeProcFixture(t, "S", "12345", "zsh", "/dev/pts/10")
		withProcRoot(t, root)
		_, alive, err := processTTY(ctx, metadata{PID: 42, ProcStart: "12345"})
		require.NoError(t, err)
		require.False(t, alive)
	})

	t.Run("non-tty stdin is alive without terminal", func(t *testing.T) {
		root := writeProcFixture(t, "S", "12345", "claude", "/dev/null")
		withProcRoot(t, root)
		tty, alive, err := processTTY(ctx, metadata{PID: 42, ProcStart: "12345"})
		require.NoError(t, err)
		require.True(t, alive)
		require.Empty(t, tty)
	})

	t.Run("canceled context is inconclusive", func(t *testing.T) {
		root := writeProcFixture(t, "S", "12345", "claude", "/dev/pts/10")
		withProcRoot(t, root)
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		_, _, err := processTTY(ctx, metadata{PID: 42, ProcStart: "12345"})
		require.ErrorIs(t, err, context.Canceled)
	})
}

func TestParseProcStatHandlesParentheses(t *testing.T) {
	fields := make([]string, 20)
	for i := range fields {
		fields[i] = "0"
	}
	fields[0] = "S"
	fields[19] = "777"
	raw := "123 (claude (x) y) " + strings.Join(fields, " ") + "\n"
	state, start, ok := parseProcStat(raw)
	require.True(t, ok)
	require.Equal(t, "S", state)
	require.Equal(t, "777", start)

	_, _, ok = parseProcStat("not a stat line")
	require.False(t, ok)
}

func TestLinuxProcessTTYDoesNotShellOut(t *testing.T) {
	// The Linux path must not depend on ps formatting or a clock; the start
	// time is compared as the exact tick count from /proc.
	root := writeProcFixture(t, "S", "282774399", "claude", "/dev/pts/10")
	withProcRoot(t, root)
	tty, alive, err := processTTY(context.Background(), metadata{PID: 42, ProcStart: "282774399"})
	require.NoError(t, err)
	require.True(t, alive)
	require.Equal(t, "/dev/pts/10", tty)
}
