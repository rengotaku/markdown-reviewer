//go:build !linux

package ptywrap

import (
	"os"
	"syscall"
)

// RunClaude on non-Linux keeps the native launch unchanged: the pty wrapper is
// only needed where the terminal emulator has no input API (Linux). The same
// command remains usable so launchers can invoke `mr claude` on every OS.
func RunClaude(args []string) error {
	bin, err := FindClaudeBinary()
	if err != nil {
		return err
	}
	return syscall.Exec(bin, append([]string{"claude"}, args...), os.Environ())
}
