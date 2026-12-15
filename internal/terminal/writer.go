// Package terminal defines terminal input independently of any AI agent.
package terminal

import (
	"context"
	"errors"
)

// ErrNoTerminal reports that no configured writer can reach the given tty —
// for example a session started without the pty wrapper. Adapters translate
// it to their own no-terminal condition so the editor falls back to copying.
var ErrNoTerminal = errors.New("no terminal writer")

type Writer interface {
	WriteText(context.Context, string, string) error
}

// Fallback tries each writer in order until one succeeds. A writer that
// reports ErrNoTerminal means "not mine, try the next transport"; any other
// error is a real delivery failure and stops the chain.
type Fallback []Writer

func (f Fallback) WriteText(ctx context.Context, tty, text string) error {
	err := ErrNoTerminal
	for _, w := range f {
		attempt := w.WriteText(ctx, tty, text)
		if attempt == nil {
			return nil
		}
		if !errors.Is(attempt, ErrNoTerminal) {
			return attempt
		}
		err = attempt
	}
	return err
}
