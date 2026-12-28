package reviewstore

import "testing"

func TestSectionLines(t *testing.T) {
	const doc = "<!-- markdown-reviewer\nx\n-->\n\nはじめに\n\n# 題\n\n文\n\n```sh\n# コメント\n```\n\n## 小見出し\n中身\n### 孫\n中身\n## 次\n終わり\n"
	for _, tc := range []struct {
		name string
		line int
		want [2]int
	}{
		{"above the first heading, below the hint", 5, [2]int{5, 5}},
		{"body text stops at the next heading of any level", 9, [2]int{7, 13}},
		{"a # inside a code block is not a heading", 12, [2]int{7, 13}},
		{"a heading covers the levels below it", 15, [2]int{15, 18}},
		{"text under it does not", 16, [2]int{15, 16}},
		{"last section", 20, [2]int{19, 20}},
	} {
		if got := SectionLines(doc, tc.line); got != tc.want {
			t.Errorf("%s: SectionLines(%d) = %v, want %v", tc.name, tc.line, got, tc.want)
		}
	}
}
