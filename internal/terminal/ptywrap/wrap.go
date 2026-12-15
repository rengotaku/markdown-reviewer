// Package ptywrap delivers terminal input through a wrapper process that owns
// the AI's pseudo-terminal, instead of asking a terminal emulator to type.
// The wrapper listens on a per-tty Unix socket in the user's runtime directory;
// the server's Writer connects to that socket with the tty path the Claude
// adapter already discovered.
package ptywrap

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	"markdown-reviewer/internal/terminal"
)

// SubmitDelay is the gap between the text and the submit CR. Pasting text and
// pressing Enter separately keeps TUIs (Claude Code's composer) from treating
// the whole burst as one multiline paste.
const SubmitDelay = 200 * time.Millisecond

type request struct {
	Text string `json:"text"`
}

type response struct {
	Error string `json:"error,omitempty"`
	OK    bool   `json:"ok"`
}

// SocketDir is where the wrapper publishes its socket. The server is a
// systemd --user service and the wrapper runs in the user's shell; both share
// XDG_RUNTIME_DIR. The /tmp fallback keeps them matching when neither has one.
func SocketDir() string {
	if dir := os.Getenv("XDG_RUNTIME_DIR"); dir != "" {
		return filepath.Join(dir, "markdown-reviewer")
	}
	return filepath.Join(os.TempDir(), fmt.Sprintf("markdown-reviewer-%d", os.Getuid()))
}

// SocketPath maps a tty device (e.g. /dev/pts/10) to the wrapper's socket.
func SocketPath(tty string) (string, error) {
	tty = filepath.Clean(tty)
	if !strings.HasPrefix(tty, "/dev/") || tty == "/dev/" {
		return "", fmt.Errorf("tty must be an absolute device path: %q", tty)
	}
	name := strings.TrimPrefix(tty, "/dev/")
	name = strings.ReplaceAll(name, string(filepath.Separator), "-")
	if name == "" || strings.Contains(name, "..") || len(name) > 80 {
		return "", fmt.Errorf("invalid tty: %q", tty)
	}
	return filepath.Join(SocketDir(), name+".sock"), nil
}

// Listen publishes the socket for tty. A leftover socket from an earlier
// wrapper on the same tty is replaced; the tty device is unique to one live
// session at a time.
func Listen(tty string) (net.Listener, error) {
	path, err := SocketPath(tty)
	if err != nil {
		return nil, err
	}
	if err = os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return nil, err
	}
	if err = os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	ln, err := net.Listen("unix", path)
	if err != nil {
		return nil, err
	}
	if err := os.Chmod(path, 0600); err != nil {
		_ = ln.Close()
		_ = os.Remove(path)
		return nil, err
	}
	return ln, nil
}

// Serve accepts send requests until the listener is closed. Each request's
// text is written, then SubmitDelay later a CR, serialized across connections.
func Serve(ln net.Listener, write func([]byte) error, delay time.Duration) {
	var mu sync.Mutex
	for {
		conn, err := ln.Accept()
		if err != nil {
			return
		}
		go func(c net.Conn) {
			defer func() { _ = c.Close() }()
			_ = c.SetDeadline(time.Now().Add(5 * time.Second))
			var req request
			if err := json.NewDecoder(c).Decode(&req); err != nil {
				_ = json.NewEncoder(c).Encode(response{Error: err.Error()})
				return
			}
			mu.Lock()
			err := write([]byte(req.Text))
			if err == nil && delay > 0 {
				time.Sleep(delay)
			}
			if err == nil {
				err = write([]byte("\r"))
			}
			mu.Unlock()
			if err != nil {
				_ = json.NewEncoder(c).Encode(response{Error: err.Error()})
				return
			}
			_ = json.NewEncoder(c).Encode(response{OK: true})
		}(conn)
	}
}

// Writer sends terminal input to a wrapper over its per-tty socket.
type Writer struct{}

func (Writer) WriteText(ctx context.Context, tty, text string) error {
	path, err := SocketPath(tty)
	if err != nil {
		return err
	}
	var dialer net.Dialer
	conn, err := dialer.DialContext(ctx, "unix", path)
	if err != nil {
		if errors.Is(err, syscall.ENOENT) || errors.Is(err, syscall.ECONNREFUSED) {
			return fmt.Errorf("%w: %s", terminal.ErrNoTerminal, tty)
		}
		return err
	}
	defer func() { _ = conn.Close() }()
	stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
	defer stop()
	if deadline, ok := ctx.Deadline(); ok {
		_ = conn.SetDeadline(deadline)
	}
	if err := json.NewEncoder(conn).Encode(request{Text: text}); err != nil {
		return err
	}
	var resp response
	if err := json.NewDecoder(conn).Decode(&resp); err != nil {
		return err
	}
	if !resp.OK {
		return fmt.Errorf("terminal wrapper: %s", resp.Error)
	}
	return nil
}

// FindClaudeBinary locates the real claude executable. MR_CLAUDE_BIN overrides
// PATH lookup so a launcher shim can point the wrapper at the real binary
// without the wrapper resolving back to the shim.
func FindClaudeBinary() (string, error) {
	if bin := os.Getenv("MR_CLAUDE_BIN"); bin != "" {
		return bin, nil
	}
	bin, err := exec.LookPath("claude")
	if err != nil {
		return "", fmt.Errorf("claude not found in PATH: %w", err)
	}
	return bin, nil
}
