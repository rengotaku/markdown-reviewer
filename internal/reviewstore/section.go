package reviewstore

import "strings"

// SectionLines returns the section that line sits in, as 1-based inclusive
// lines without the blank ones around it: from the nearest heading at or above
// line down to the next heading of any level. When line is itself a heading,
// the section also takes in the levels below it — a comment on a heading is
// about everything under it. Above the first heading it starts after the hint
// and front matter.
func SectionLines(content string, line int) [2]int {
	lines := strings.Split(content, "\n")
	first, last := strings.Count(content[:preambleLen(content)], "\n")+1, len(lines)
	level := 0 // of the heading on line; 0 when line is not a heading
	for _, h := range renderDoc(content).headings {
		at := h.line + 1
		if at <= line {
			first, level = at, 0
			if at == line {
				level = h.level
			}
		} else if level == 0 || h.level <= level {
			last = at - 1
			break
		}
	}
	first = min(first, line)
	for first < line && strings.TrimSpace(lines[first-1]) == "" {
		first++
	}
	for last > line && strings.TrimSpace(lines[last-1]) == "" {
		last--
	}
	return [2]int{first, last}
}
