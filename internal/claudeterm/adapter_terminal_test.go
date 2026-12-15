package claudeterm

import (
	"context"
	"testing"

	"github.com/stretchr/testify/require"

	"markdown-reviewer/internal/agent"
	"markdown-reviewer/internal/terminal"
)

func TestSendMapsNoTerminalWriterToErrNoTerminal(t *testing.T) {
	adapter, put := fixture(t)
	put(metadata{PID: 1, SessionID: "s", Cwd: "/work", Status: "idle"})
	sessions, err := adapter.Sessions(context.Background())
	require.NoError(t, err)
	require.Len(t, sessions, 1)
	adapter.writer = writerFunc(func(context.Context, string, string) error {
		return terminal.ErrNoTerminal
	})
	require.ErrorIs(t, adapter.Send(context.Background(), sessions[0], "command"), agent.ErrNoTerminal)
}
