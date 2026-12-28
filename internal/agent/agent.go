// Package agent selects a review recipient independently of the AI or transport.
package agent

import (
	"context"
	"errors"
	"log/slog"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"
)

// Session is a live session normalized by an adapter. Instance identifies the
// process incarnation and is opaque to the selector. PID may be zero for an
// adapter whose sessions are not identified by local processes.
type Session struct {
	ID       string
	Cwd      string
	Name     string
	Instance string
	PID      int
	Ready    bool
	// Background means the turn has ended but a background task is still
	// running. Only meaningful when Ready is true.
	Background bool
}

type Identity struct {
	AgentID   string `json:"agent_id"`
	SessionID string `json:"session_id"`
	PID       int    `json:"pid,omitempty"`
}

type Result struct {
	Command     string `json:"command"`
	Reason      string `json:"reason,omitempty"`
	SessionName string `json:"session_name,omitempty"`
	AgentID     string `json:"agent_id,omitempty"`
	Sent        bool   `json:"sent"`
}

// Status is the recipient's state as shown on screen. State is one of
// "none", "idle", "busy" or "background".
type Status struct {
	State       string `json:"state"`
	SessionName string `json:"session_name,omitempty"`
	AgentID     string `json:"agent_id,omitempty"`
}

var (
	ErrBusy       = errors.New("session is not ready for input")
	ErrNoSession  = errors.New("session no longer exists")
	ErrNoTerminal = errors.New("session has no supported terminal")
)

// Adapter owns discovery, native status interpretation and actual delivery.
// Send must revalidate the session's incarnation and readiness immediately
// before delivery. The shared selector never interprets native metadata.
type Adapter interface {
	ID() string
	Sessions(context.Context) ([]Session, error)
	Send(context.Context, Session, string) error
}

// Sender is the interface consumed by HTTP handlers.
type Sender interface {
	Register(context.Context, string, Identity) bool
	Send(context.Context, string) Result
	Status(context.Context, string) Status
	TakeSummary(context.Context, string) (Summary, bool)
}

type Service struct {
	owners    map[string]Identity
	pending   map[string]pending
	storePath string
	adapters  []Adapter
	mu        sync.Mutex
	sending   sync.Mutex
	saveMu    sync.Mutex
}

func New(adapters ...Adapter) *Service {
	seen := make(map[string]bool)
	for _, adapter := range adapters {
		if adapter == nil || adapter.ID() == "" || seen[adapter.ID()] {
			panic("agent: adapters must have unique, non-empty IDs")
		}
		seen[adapter.ID()] = true
	}
	return &Service{adapters: append([]Adapter(nil), adapters...), owners: make(map[string]Identity)}
}

func canonical(path string) string {
	if resolved, err := filepath.EvalSymlinks(path); err == nil {
		return resolved
	}
	return filepath.Clean(path)
}

func contains(dir, path string) bool {
	rel, err := filepath.Rel(canonical(dir), canonical(path))
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) && !filepath.IsAbs(rel)
}

// hasControlChar reports whether path holds a character a terminal acts on
// instead of showing. A CR in the typed command would submit it early and turn
// the rest of the file name into separate input; quoting does not prevent that.
func hasControlChar(path string) bool {
	return strings.ContainsFunc(path, unicode.IsControl)
}

// ReviewCommand is what the "AI へ送信" button types into the session.
func ReviewCommand(path string) string {
	return "mr brief " + ShellQuote(path)
}

// ShellQuote wraps s in single quotes, so that a command built from it can be
// pasted into a shell as it is.
func ShellQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", "'\"'\"'") + "'"
}

func (s *Service) Register(ctx context.Context, path string, id Identity) bool {
	if id.AgentID == "" || id.SessionID == "" || id.PID < 0 {
		return false
	}
	for _, adapter := range s.adapters {
		if adapter.ID() != id.AgentID {
			continue
		}
		sessions, err := adapter.Sessions(ctx)
		if err != nil {
			return false
		}
		for _, session := range sessions {
			if session.ID != id.SessionID || (id.PID != 0 && session.PID != id.PID) {
				continue
			}
			s.mu.Lock()
			s.owners[canonical(path)] = id
			s.mu.Unlock()
			s.save()
			return true
		}
	}
	return false
}

type candidate struct {
	adapter Adapter
	session Session
}

// choose returns the session Send would deliver to. It returns nil when there
// is none, including when the registered owner's adapter cannot be queried.
func (s *Service) choose(ctx context.Context, path string) *candidate {
	s.mu.Lock()
	owner, registered := s.owners[canonical(path)]
	s.mu.Unlock()
	var candidates []candidate
	var chosen *candidate
	for _, adapter := range s.adapters {
		sessions, err := adapter.Sessions(ctx)
		if err != nil {
			if registered && adapter.ID() == owner.AgentID {
				return nil
			}
			// An unavailable non-owner must not disable other adapters.
			continue
		}
		for _, session := range sessions {
			if session.ID == "" || !filepath.IsAbs(session.Cwd) {
				continue
			}
			item := candidate{adapter: adapter, session: session}
			candidates = append(candidates, item)
			if registered && adapter.ID() == owner.AgentID && session.ID == owner.SessionID && (owner.PID == 0 || session.PID == owner.PID) {
				selected := item
				chosen = &selected
			}
		}
	}
	if chosen != nil {
		return chosen
	}
	sort.Slice(candidates, func(i, j int) bool {
		a, b := candidates[i], candidates[j]
		ac, bc := canonical(a.session.Cwd), canonical(b.session.Cwd)
		if len(ac) != len(bc) {
			return len(ac) > len(bc)
		}
		if a.adapter.ID() != b.adapter.ID() {
			return a.adapter.ID() < b.adapter.ID()
		}
		return a.session.ID < b.session.ID
	})
	for i := range candidates {
		if contains(candidates[i].session.Cwd, path) {
			return &candidates[i]
		}
	}
	return nil
}

// Status reports the state of the session Send would choose, without sending.
func (s *Service) Status(ctx context.Context, path string) Status {
	chosen := s.choose(ctx, path)
	if chosen == nil {
		return Status{State: "none"}
	}
	status := Status{State: "idle", AgentID: chosen.adapter.ID(), SessionName: chosen.session.Name}
	switch {
	case !chosen.session.Ready:
		status.State = "busy"
	case chosen.session.Background:
		status.State = "background"
	}
	return status
}

func (s *Service) Send(ctx context.Context, path string) (result Result) {
	start := time.Now()
	ctx, timed := withSteps(ctx)
	// #402: one line per send with the time each part took, so a slow send
	// can be traced to choosing the recipient, revalidating it or writing.
	defer func() {
		attrs := []any{"sent", result.Sent, "reason", result.Reason, "agent", result.AgentID,
			"total_ms", time.Since(start).Milliseconds()}
		slog.Info("agent: send", append(attrs, timed.attrs()...)...)
	}()
	result = Result{Command: ReviewCommand(path), Reason: "no_session"}
	if hasControlChar(path) {
		result.Reason = "unsafe_path"
		return result
	}
	if !s.sending.TryLock() {
		result.Reason = "busy"
		return result
	}
	defer s.sending.Unlock()
	done := TimeStep(ctx, "choose")
	chosen := s.choose(ctx, path)
	done()
	if chosen == nil {
		return result
	}
	result.AgentID, result.SessionName = chosen.adapter.ID(), chosen.session.Name
	if !chosen.session.Ready {
		result.Reason = "busy"
		return result
	}
	sentAt := time.Now()
	err := chosen.adapter.Send(ctx, chosen.session, result.Command)
	switch {
	case err == nil:
		result.Sent, result.Reason = true, ""
		s.remember(path, chosen, sentAt)
	case errors.Is(err, ErrBusy):
		result.Reason = "busy"
	case errors.Is(err, ErrNoSession):
		result.Reason = "no_session"
	case errors.Is(err, ErrNoTerminal):
		result.Reason = "no_terminal"
	default:
		result.Reason = "send_failed"
	}
	return result
}
