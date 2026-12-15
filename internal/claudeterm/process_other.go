//go:build !linux && !darwin

package claudeterm

import "context"

func processTTY(context.Context, metadata) (string, bool, error) {
	return "", false, nil
}
