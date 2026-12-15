//go:build linux

package claudeterm

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// procRoot is a variable so tests can point the reader at a fixture tree.
var procRoot = "/proc"

// processTTY checks the Linux process directly: /proc/<pid>/stat carries the
// same start-time ticks Claude records as procStart, and /proc/<pid>/fd/0
// resolves to the controlling pty. A mismatch or missing process is dead; an
// unreadable file is an inconclusive check, never "dead".
func processTTY(ctx context.Context, s metadata) (string, bool, error) {
	if err := ctx.Err(); err != nil {
		return "", false, err
	}
	dir := filepath.Join(procRoot, strconv.Itoa(s.PID))
	raw, err := os.ReadFile(filepath.Join(dir, "stat"))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return "", false, nil
		}
		return "", false, fmt.Errorf("read %s/stat: %w", dir, err)
	}
	state, start, ok := parseProcStat(string(raw))
	if !ok {
		return "", false, nil
	}
	if state == "Z" || state == "X" || start != s.ProcStart {
		return "", false, nil
	}
	comm, err := os.ReadFile(filepath.Join(dir, "comm"))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return "", false, nil
		}
		return "", false, fmt.Errorf("read %s/comm: %w", dir, err)
	}
	if !strings.Contains(strings.ToLower(strings.TrimSpace(string(comm))), "claude") {
		return "", false, nil
	}
	if err = ctx.Err(); err != nil {
		return "", false, err
	}
	tty, err := os.Readlink(filepath.Join(dir, "fd", "0"))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return "", true, nil
		}
		return "", false, fmt.Errorf("read %s/fd/0: %w", dir, err)
	}
	if isSupportedTTY(tty) {
		return tty, true, nil
	}
	return "", true, nil
}

// parseProcStat extracts the state and start-time fields from
// /proc/<pid>/stat. The comm field is parenthesized and may itself contain
// spaces or ')', so fields are counted after the last ')'.
func parseProcStat(raw string) (state, start string, ok bool) {
	end := strings.LastIndex(raw, ")")
	if end < 0 || end+1 >= len(raw) {
		return "", "", false
	}
	fields := strings.Fields(raw[end+1:])
	// field 3 (state) is fields[0]; field 22 (starttime) is fields[19].
	if len(fields) <= 19 {
		return "", "", false
	}
	return fields[0], fields[19], true
}

func isSupportedTTY(tty string) bool {
	if strings.HasPrefix(tty, "/dev/pts/") {
		_, err := strconv.Atoi(strings.TrimPrefix(tty, "/dev/pts/"))
		return err == nil
	}
	if strings.HasPrefix(tty, "/dev/tty") {
		_, err := strconv.Atoi(strings.TrimPrefix(tty, "/dev/tty"))
		return err == nil
	}
	return false
}
