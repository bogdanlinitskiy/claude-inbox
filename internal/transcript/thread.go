package transcript

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
)

// Entry kinds of a Thread.
const (
	KindUser   = "user"
	KindClaude = "claude"
	// KindTool is one tool call with its result.
	KindTool = "tool"
	// KindError is an API error Claude Code wrote in place of a reply.
	KindError = "error"
	// KindNote marks what neither side wrote: a stopped turn, a compacted history.
	KindNote = "note"
)

const (
	// A thread is read from the end: what is on screen first is the latest, and a transcript can be tens of MB.
	threadTailBytes = 2 << 20
	threadEntries   = 300
	maxEntryRunes   = 20000
	maxDetailRunes  = 4000
	maxOutputRunes  = 4000

	typeAttachment   = "attachment"
	typeToolUse      = "tool_use"
	typeToolResult   = "tool_result"
	queuedCommand    = "queued_command"
	queuedPrompt     = "prompt"
	interruptedStart = "[Request interrupted"

	noteInterrupted = "You stopped Claude here."
	noteCompacted   = "Claude Code summarized the conversation up to here."
)

// Entry is one step of a conversation: what the user or Claude said (Text), or a tool call (Name, Detail, Output).
type Entry struct {
	Kind string `json:"kind"`
	Text string `json:"text,omitempty"`
	// ID is the tool call's own id, stable while the call runs and after.
	ID     string `json:"id,omitempty"`
	Name   string `json:"name,omitempty"`
	Detail string `json:"detail,omitempty"`
	Output string `json:"output,omitempty"`
	// Done: the result has arrived. Failed: it was an error.
	Done   bool `json:"done,omitempty"`
	Failed bool `json:"failed,omitempty"`
}

// Thread is the last part of a conversation, oldest entry first. Version changes when the transcript does; Cut says
// that earlier entries were left out.
type Thread struct {
	Version string  `json:"version"`
	Entries []Entry `json:"entries"`
	Cut     bool    `json:"cut"`
}

type block struct {
	Type      string          `json:"type"`
	Text      string          `json:"text"`
	ID        string          `json:"id"`
	Name      string          `json:"name"`
	Input     json.RawMessage `json:"input"`
	ToolUseID string          `json:"tool_use_id"`
	Content   json.RawMessage `json:"content"`
	IsError   bool            `json:"is_error"`
}

// threadLine is a transcript line with the fields only a thread reads.
type threadLine struct {
	line
	IsSidechain       bool `json:"isSidechain"`
	IsCompactSummary  bool `json:"isCompactSummary"`
	IsAPIErrorMessage bool `json:"isApiErrorMessage"`
	Attachment        struct {
		Type        string          `json:"type"`
		CommandMode string          `json:"commandMode"`
		Prompt      json.RawMessage `json:"prompt"`
	} `json:"attachment"`
}

// ReadThread returns the last part of the conversation with the given id. With have, the version the caller already
// holds, changed is false and the thread empty when nothing was written since.
func ReadThread(root, id, have string) (t Thread, changed bool, err error) {
	path, err := pathOf(root, id)
	if err != nil {
		return Thread{}, false, err
	}
	info, err := os.Stat(path)
	if errors.Is(err, os.ErrNotExist) {
		return Thread{}, false, ErrNotFound
	}
	if err != nil {
		return Thread{}, false, fmt.Errorf("stat transcript: %w", err)
	}
	version := fmt.Sprintf("%d-%d", info.Size(), info.ModTime().UnixNano())
	if version == have {
		return Thread{}, false, nil
	}
	_, tail, _, err := window(path, threadTailBytes)
	if errors.Is(err, os.ErrNotExist) {
		return Thread{}, false, ErrNotFound
	}
	if err != nil {
		return Thread{}, false, err
	}
	entries := threadOf(tail)
	cutOff := len(entries) > threadEntries
	if cutOff {
		entries = entries[len(entries)-threadEntries:]
	}
	return Thread{Version: version, Entries: entries, Cut: cutOff || info.Size() > threadTailBytes}, true, nil
}

func threadOf(buf []byte) []Entry {
	entries := []Entry{}
	// Where each tool call sits, so its result, a later line, joins it.
	calls := map[string]int{}
	for raw := range strings.SplitSeq(string(buf), "\n") {
		var l threadLine
		if json.Unmarshal([]byte(raw), &l) != nil || l.IsSidechain {
			continue
		}
		switch l.Type {
		case typeAttachment:
			// A message typed while Claude works is recorded as an attachment of the step that read it.
			if a := l.Attachment; a.Type == queuedCommand && a.CommandMode == queuedPrompt {
				if text := strings.TrimSpace(allText(a.Prompt)); text != "" {
					entries = append(entries, Entry{Kind: KindUser, Text: cut(text, maxEntryRunes)})
				}
			}
		case typeUser:
			for _, b := range blocksOf(l.Message.Content) {
				if i, ok := calls[b.ToolUseID]; ok && b.Type == typeToolResult {
					entries[i].Output = cut(strings.TrimRight(allText(b.Content), "\n"), maxOutputRunes)
					entries[i].Done, entries[i].Failed = true, b.IsError
				}
			}
			if e, ok := said(l); ok {
				entries = append(entries, e)
			}
		case typeAssistant:
			for _, b := range blocksOf(l.Message.Content) {
				switch {
				case b.Type == typeToolUse:
					calls[b.ID] = len(entries)
					entries = append(entries, Entry{Kind: KindTool, ID: b.ID, Name: b.Name, Detail: cut(detailOf(b.Input), maxDetailRunes)})
				case b.Type == typeTextBlock && strings.TrimSpace(b.Text) != "":
					kind := KindClaude
					if l.IsAPIErrorMessage {
						kind = KindError
					}
					entries = append(entries, Entry{Kind: kind, Text: cut(strings.TrimSpace(b.Text), maxEntryRunes)})
				}
			}
		}
	}
	return entries
}

// said is what a user line adds to the thread: the typed text, or a note for a line Claude Code wrote in the user's
// name.
func said(l threadLine) (Entry, bool) {
	if l.IsCompactSummary {
		return Entry{Kind: KindNote, Text: noteCompacted}, true
	}
	text, _ := typed(l.line)
	if text == "" {
		return Entry{}, false
	}
	if strings.HasPrefix(text, interruptedStart) {
		return Entry{Kind: KindNote, Text: noteInterrupted}, true
	}
	return Entry{Kind: KindUser, Text: cut(text, maxEntryRunes)}, true
}

// detailOf is the one input field that says what a tool call does, in the order the tools name it; "" when it has
// none of them.
func detailOf(input json.RawMessage) string {
	var fields map[string]any
	if json.Unmarshal(input, &fields) != nil {
		return ""
	}
	for _, name := range []string{"command", "file_path", "notebook_path", "pattern", "url", "query", "description", "skill", "prompt"} {
		if v, ok := fields[name].(string); ok && v != "" {
			return v
		}
	}
	return ""
}

// blocksOf returns a message's blocks; none when the content is plain text.
func blocksOf(content json.RawMessage) []block {
	var blocks []block
	if json.Unmarshal(content, &blocks) != nil {
		return nil
	}
	return blocks
}

// allText joins every text block of a content, or returns the content itself when it is plain text.
func allText(content json.RawMessage) string {
	var text string
	if json.Unmarshal(content, &text) == nil {
		return text
	}
	var parts []string
	for _, b := range blocksOf(content) {
		if b.Type == typeTextBlock {
			parts = append(parts, b.Text)
		}
	}
	return strings.Join(parts, "\n")
}
