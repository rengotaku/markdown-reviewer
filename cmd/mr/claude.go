package main

import "markdown-reviewer/internal/terminal/ptywrap"

// cmdClaude runs the real claude under a pty wrapper so the editor's send
// button can deliver commands to this session on terminals without an input
// API (Linux). Arguments after "claude" go to claude unchanged.
func cmdClaude(args []string) error {
	if len(args) > 0 && args[0] == "--" {
		args = args[1:]
	}
	return ptywrap.RunClaude(args)
}
