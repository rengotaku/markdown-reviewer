//go:build darwin

package claudeterm

import (
	"bytes"
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

var ttyPattern = regexp.MustCompile(`^ttys[0-9]+$`)

func processTTY(ctx context.Context, s metadata) (string, bool, error) {
	cmd := exec.CommandContext(ctx, "/bin/ps", "-o", "tty=,lstart=,comm=", "-p", strconv.Itoa(s.PID))
	// Claude's procStart is UTC, while ps otherwise formats in the local zone.
	cmd.Env = append(os.Environ(), "TZ=UTC", "LC_ALL=C")
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	raw, err := cmd.Output()
	if err != nil {
		// ps exits 1 with no output at all when the PID does not exist; that
		// is the only failure that proves the process is gone. Anything else
		// (killed by ctx, failed to start, an error message) is inconclusive.
		var exit *exec.ExitError
		if errors.As(err, &exit) && exit.ExitCode() == 1 && len(bytes.TrimSpace(raw)) == 0 && stderr.Len() == 0 {
			return "", false, nil
		}
		return "", false, err
	}
	fields := strings.Fields(string(raw))
	if len(fields) < 7 || strings.Join(fields[1:6], " ") != strings.Join(strings.Fields(s.ProcStart), " ") {
		return "", false, nil
	}
	if !strings.Contains(strings.ToLower(filepath.Base(fields[6])), "claude") {
		return "", false, nil
	}
	if !ttyPattern.MatchString(fields[0]) {
		return "", true, nil
	}
	return "/dev/" + fields[0], true, nil
}
