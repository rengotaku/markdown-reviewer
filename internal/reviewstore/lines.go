package reviewstore

import (
	"bufio"
	"bytes"
	"errors"
	"fmt"
	"io"
)

// eachLine calls fn with every non-blank line of r. Lines have no length
// limit: one line holds a whole document, and a cap that the writer does not
// share would leave a file that can be written but never read again.
func eachLine(r io.Reader, fn func(line []byte) error) error {
	br := bufio.NewReader(r)
	for {
		raw, err := br.ReadBytes('\n')
		if err != nil && !errors.Is(err, io.EOF) {
			return fmt.Errorf("reviewstore: read lines: %w", err)
		}
		if line := bytes.TrimSpace(raw); len(line) > 0 {
			if ferr := fn(line); ferr != nil {
				return ferr
			}
		}
		if err != nil {
			return nil
		}
	}
}
