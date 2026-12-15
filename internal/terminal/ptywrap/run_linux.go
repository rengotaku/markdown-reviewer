//go:build linux

package ptywrap

import (
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"os/signal"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/unix"
)

// RunClaude starts the real claude inside a pseudo-terminal it owns, publishes
// the per-tty socket for markdown-reviewer, and relays the terminal. When
// stdin/stdout are not a tty (claude -p, pipes), it execs claude unchanged.
func RunClaude(args []string) error {
	return runClaude(os.Stdin, os.Stdout, args)
}

func runClaude(stdin, stdout *os.File, args []string) error {
	bin, err := FindClaudeBinary()
	if err != nil {
		return err
	}
	if !isTTY(int(stdin.Fd())) || !isTTY(int(stdout.Fd())) {
		return syscall.Exec(bin, append([]string{"claude"}, args...), os.Environ())
	}

	master, slave, tty, err := openPTY()
	if err != nil {
		return err
	}
	defer func() { _ = master.Close() }()

	ln, err := Listen(tty)
	if err != nil {
		_ = slave.Close()
		return err
	}
	socketPath, _ := SocketPath(tty)
	defer func() {
		_ = ln.Close()
		if socketPath != "" {
			_ = os.Remove(socketPath)
		}
	}()

	stdinFD := int(stdin.Fd())
	oldTermios, err := makeRaw(stdinFD)
	if err != nil {
		_ = slave.Close()
		return err
	}
	defer func() { _ = unix.IoctlSetTermios(stdinFD, unix.TCSETS, oldTermios) }()

	if ws, err := unix.IoctlGetWinsize(int(stdout.Fd()), unix.TIOCGWINSZ); err == nil {
		_ = unix.IoctlSetWinsize(int(master.Fd()), unix.TIOCSWINSZ, ws)
	}

	stop := make(chan struct{})
	defer close(stop)

	winch := make(chan os.Signal, 1)
	signal.Notify(winch, syscall.SIGWINCH)
	defer signal.Stop(winch)
	go func() {
		for {
			select {
			case <-winch:
				if ws, err := unix.IoctlGetWinsize(int(stdout.Fd()), unix.TIOCGWINSZ); err == nil {
					_ = unix.IoctlSetWinsize(int(master.Fd()), unix.TIOCSWINSZ, ws)
				}
			case <-stop:
				return
			}
		}
	}()

	cmd := exec.Command(bin, args...)
	cmd.Args[0] = "claude"
	cmd.Stdin = slave
	cmd.Stdout = slave
	cmd.Stderr = slave
	cmd.Env = os.Environ()
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true, Setctty: true, Ctty: 0}
	if err := cmd.Start(); err != nil {
		_ = slave.Close()
		return err
	}
	_ = slave.Close()

	forward := make(chan os.Signal, 1)
	signal.Notify(forward, syscall.SIGTERM, syscall.SIGHUP, syscall.SIGQUIT, syscall.SIGINT)
	defer signal.Stop(forward)
	go func() {
		for {
			select {
			case sig := <-forward:
				if s, ok := sig.(syscall.Signal); ok {
					_ = unix.Kill(-cmd.Process.Pid, s)
				}
			case <-stop:
				return
			}
		}
	}()

	go Serve(ln, func(p []byte) error {
		_, err := master.Write(p)
		return err
	}, SubmitDelay)

	go func() { _, _ = io.Copy(master, stdin) }()

	relayDone := make(chan struct{})
	go func() {
		_, _ = io.Copy(stdout, master)
		close(relayDone)
	}()

	waitErr := cmd.Wait()
	select {
	case <-relayDone:
	case <-time.After(100 * time.Millisecond):
	}
	_ = master.Close()
	<-relayDone
	return exitResult(waitErr)
}

func exitResult(err error) error {
	if err == nil {
		return nil
	}
	var exitErr *exec.ExitError
	if errors.As(err, &exitErr) {
		return exitErr
	}
	return err
}

func isTTY(fd int) bool {
	_, err := unix.IoctlGetTermios(fd, unix.TCGETS)
	return err == nil
}

func openPTY() (master, slave *os.File, slavePath string, err error) {
	masterFD, err := unix.Open("/dev/ptmx", unix.O_RDWR|unix.O_NOCTTY|unix.O_CLOEXEC, 0)
	if err != nil {
		return nil, nil, "", fmt.Errorf("open /dev/ptmx: %w", err)
	}
	cleanupMaster := func() { _ = unix.Close(masterFD) }

	var unlock int32
	if _, _, errno := unix.Syscall(unix.SYS_IOCTL, uintptr(masterFD), uintptr(unix.TIOCSPTLCK), uintptr(unsafe.Pointer(&unlock))); errno != 0 {
		cleanupMaster()
		return nil, nil, "", fmt.Errorf("unlock pty: %w", errno)
	}
	var number uint32
	if _, _, errno := unix.Syscall(unix.SYS_IOCTL, uintptr(masterFD), uintptr(unix.TIOCGPTN), uintptr(unsafe.Pointer(&number))); errno != 0 {
		cleanupMaster()
		return nil, nil, "", fmt.Errorf("get pty number: %w", errno)
	}
	slavePath = fmt.Sprintf("/dev/pts/%d", number)
	slaveFD, err := unix.Open(slavePath, unix.O_RDWR|unix.O_NOCTTY|unix.O_CLOEXEC, 0)
	if err != nil {
		cleanupMaster()
		return nil, nil, "", fmt.Errorf("open %s: %w", slavePath, err)
	}
	return os.NewFile(uintptr(masterFD), "ptmx"), os.NewFile(uintptr(slaveFD), slavePath), slavePath, nil
}

func makeRaw(fd int) (*unix.Termios, error) {
	old, err := unix.IoctlGetTermios(fd, unix.TCGETS)
	if err != nil {
		return nil, fmt.Errorf("read termios: %w", err)
	}
	raw := *old
	raw.Iflag &^= unix.IGNBRK | unix.BRKINT | unix.PARMRK | unix.ISTRIP | unix.INLCR | unix.IGNCR | unix.ICRNL | unix.IXON
	raw.Oflag &^= unix.OPOST
	raw.Lflag &^= unix.ECHO | unix.ECHONL | unix.ICANON | unix.ISIG | unix.IEXTEN
	raw.Cflag &^= unix.CSIZE | unix.PARENB
	raw.Cflag |= unix.CS8
	raw.Cc[unix.VMIN] = 1
	raw.Cc[unix.VTIME] = 0
	if err := unix.IoctlSetTermios(fd, unix.TCSETS, &raw); err != nil {
		return nil, fmt.Errorf("set raw mode: %w", err)
	}
	return old, nil
}
