package complete

import (
	"io"
	"os"
	"strings"
)

const fence = "---"

// readMeta reads what the head of a command's file says about it. A file without a description is described by its
// first line of text, as Claude Code does.
func readMeta(path string) (map[string]string, bool) {
	f, err := os.Open(path)
	if err != nil {
		return nil, false
	}
	defer func() { _ = f.Close() }()
	buf, err := io.ReadAll(io.LimitReader(f, maxFrontmatter))
	if err != nil {
		return nil, false
	}
	meta, body := parseMeta(string(buf))
	if meta["description"] == "" {
		for line := range strings.Lines(body) {
			if line = strings.TrimSpace(strings.TrimLeft(line, "# ")); line != "" {
				meta["description"] = line
				break
			}
		}
	}
	return meta, true
}

// parseMeta reads the top-level text fields of a frontmatter block. It is no YAML parser on purpose: many published
// skills have a description with a colon in it, which YAML rejects and Claude Code accepts.
func parseMeta(text string) (meta map[string]string, body string) {
	meta = map[string]string{}
	text = strings.ReplaceAll(strings.TrimPrefix(text, "\ufeff"), "\r\n", "\n")
	if !strings.HasPrefix(text, fence+"\n") {
		return meta, text
	}
	lines := strings.Split(text, "\n")[1:]
	key := ""
	for i, line := range lines {
		if strings.TrimRight(line, " ") == fence {
			body = strings.Join(lines[i+1:], "\n")
			break
		}
		if key != "" && strings.HasPrefix(line, " ") {
			// A long value goes on in the indented lines under its key.
			meta[key] = strings.TrimSpace(meta[key] + " " + strings.TrimSpace(line))
			continue
		}
		name, value, ok := strings.Cut(line, ":")
		if !ok || strings.ContainsAny(name, " #") {
			key = ""
			continue
		}
		key = strings.TrimSpace(name)
		value = strings.TrimSpace(value)
		if strings.HasPrefix(value, ">") || strings.HasPrefix(value, "|") {
			value = ""
		}
		meta[key] = value
	}
	for k, v := range meta {
		meta[k] = unquote(v)
	}
	return meta, body
}

func unquote(v string) string {
	if len(v) < 2 || v[0] != v[len(v)-1] {
		return v
	}
	switch v[0] {
	case '"':
		return strings.NewReplacer(`\"`, `"`, `\\`, `\`).Replace(v[1 : len(v)-1])
	case '\'':
		return strings.ReplaceAll(v[1:len(v)-1], "''", "'")
	}
	return v
}
