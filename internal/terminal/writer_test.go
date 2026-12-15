package terminal

import (
	"context"
	"errors"
	"testing"

	"github.com/stretchr/testify/require"
)

type stubWriter struct {
	err   error
	calls int
}

func (s *stubWriter) WriteText(context.Context, string, string) error {
	s.calls++
	return s.err
}

func TestFallbackWriter(t *testing.T) {
	ctx := context.Background()

	t.Run("uses the first transport that reaches the tty", func(t *testing.T) {
		first := &stubWriter{err: ErrNoTerminal}
		second := &stubWriter{}
		require.NoError(t, (Fallback{first, second}).WriteText(ctx, "/dev/pts/1", "x"))
		require.Equal(t, 1, first.calls)
		require.Equal(t, 1, second.calls)
	})

	t.Run("a real failure stops the chain", func(t *testing.T) {
		first := &stubWriter{err: errors.New("boom")}
		second := &stubWriter{}
		require.ErrorContains(t, (Fallback{first, second}).WriteText(ctx, "/dev/pts/1", "x"), "boom")
		require.Equal(t, 0, second.calls)
	})

	t.Run("no transport keeps ErrNoTerminal", func(t *testing.T) {
		require.ErrorIs(t, (Fallback{&stubWriter{err: ErrNoTerminal}}).WriteText(ctx, "/dev/pts/1", "x"), ErrNoTerminal)
		require.ErrorIs(t, (Fallback{}).WriteText(ctx, "/dev/pts/1", "x"), ErrNoTerminal)
	})
}
