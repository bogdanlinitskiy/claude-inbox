package transcript

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func claudeLine(t *testing.T, blocks ...map[string]any) string {
	return jsonLine(t, map[string]any{"type": "assistant", "cwd": dir, "message": map[string]any{"content": blocks}})
}

func textBlock(text string) map[string]any { return map[string]any{"type": "text", "text": text} }

func toolUse(id, name string, input map[string]any) map[string]any {
	return map[string]any{"type": "tool_use", "id": id, "name": name, "input": input}
}

func toolResult(id string, content any, failed bool) []map[string]any {
	return []map[string]any{{"type": "tool_result", "tool_use_id": id, "content": content, "is_error": failed}}
}

func readThread(t *testing.T, lines ...string) Thread {
	t.Helper()
	root := t.TempDir()
	writeRaw(t, root, projectID, idNew, time.Now(), lines...)
	thread, changed, err := ReadThread(root, idNew, "")
	require.NoError(t, err)
	require.True(t, changed)
	return thread
}

func TestReadThreadJoinsToolCallsWithTheirResults(t *testing.T) {
	thread := readThread(t,
		userLine(t, "Write the notes", false),
		claudeLine(t, map[string]any{"type": "thinking", "thinking": "hm"}, textBlock("I'll look first.")),
		claudeLine(t, toolUse("a", "Bash", map[string]any{"command": "git log", "description": "Read the log"})),
		claudeLine(t, toolUse("b", "Read", map[string]any{"file_path": "/x/CHANGELOG.md"})),
		userLine(t, toolResult("b", []map[string]any{textBlock("one"), textBlock("two")}, false), false),
		userLine(t, toolResult("a", "fatal: not a repository\n", true), false),
		claudeLine(t, toolUse("c", "Bash", map[string]any{"command": "sleep 60"})),
	)

	assert.Equal(t, []Entry{
		{Kind: KindUser, Text: "Write the notes"},
		{Kind: KindClaude, Text: "I'll look first."},
		{Kind: KindTool, ID: "a", Name: "Bash", Detail: "git log", Output: "fatal: not a repository", Done: true, Failed: true},
		{Kind: KindTool, ID: "b", Name: "Read", Detail: "/x/CHANGELOG.md", Output: "one\ntwo", Done: true},
		{Kind: KindTool, ID: "c", Name: "Bash", Detail: "sleep 60"},
	}, thread.Entries)
	assert.False(t, thread.Cut)
}

func TestReadThreadKeepsOnlyWhatWasSaid(t *testing.T) {
	queued := func(mode string) string {
		return jsonLine(t, map[string]any{"type": "attachment", "attachment": map[string]any{"type": "queued_command", "commandMode": mode, "prompt": "also " + mode}})
	}
	thread := readThread(t,
		userLine(t, "<local-command-stdout>ok</local-command-stdout>", false),
		userLine(t, "a caveat", true),
		userLine(t, "<command-name>/clear</command-name>", false),
		jsonLine(t, map[string]any{"type": "user", "isSidechain": true, "message": map[string]any{"content": "a subagent's prompt"}}),
		jsonLine(t, map[string]any{"type": "user", "isCompactSummary": true, "message": map[string]any{"content": "a long summary"}}),
		queued("prompt"), queued("task-notification"),
		userLine(t, []map[string]any{textBlock("[Request interrupted by user]")}, false),
		jsonLine(t, map[string]any{"type": "assistant", "isApiErrorMessage": true, "message": map[string]any{"content": []map[string]any{textBlock("Please run /login")}}}),
	)

	assert.Equal(t, []Entry{
		{Kind: KindUser, Text: "/clear"},
		{Kind: KindNote, Text: noteCompacted},
		{Kind: KindUser, Text: "also prompt"},
		{Kind: KindNote, Text: noteInterrupted},
		{Kind: KindError, Text: "Please run /login"},
	}, thread.Entries)
}

func TestReadThreadSaysWhenNothingChanged(t *testing.T) {
	root := t.TempDir()
	at := time.Now()
	writeRaw(t, root, projectID, idNew, at, userLine(t, "one", false))
	first, _, err := ReadThread(root, idNew, "")
	require.NoError(t, err)

	_, changed, err := ReadThread(root, idNew, first.Version)
	require.NoError(t, err)
	assert.False(t, changed)

	writeRaw(t, root, projectID, idNew, at, userLine(t, "one", false), userLine(t, "two", false))
	second, changed, err := ReadThread(root, idNew, first.Version)
	require.NoError(t, err)
	assert.True(t, changed)
	assert.Len(t, second.Entries, 2)

	_, _, err = ReadThread(root, idOld, "")
	require.ErrorIs(t, err, ErrNotFound)
	_, _, err = ReadThread(root, "../x", "")
	require.ErrorIs(t, err, ErrNotFound)
}

func TestReadThreadKeepsTheEndOfALongConversation(t *testing.T) {
	var many []string
	for i := range threadEntries + 5 {
		many = append(many, userLine(t, fmt.Sprintf("prompt %d", i), false))
	}
	thread := readThread(t, many...)
	require.Len(t, thread.Entries, threadEntries)
	assert.True(t, thread.Cut)
	assert.Equal(t, "prompt 5", thread.Entries[0].Text)

	// The window starts inside the first line, which is then no line at all.
	thread = readThread(t, userLine(t, strings.Repeat("x", threadTailBytes), false), userLine(t, "last", false))
	assert.Equal(t, []Entry{{Kind: KindUser, Text: "last"}}, thread.Entries)
	assert.True(t, thread.Cut)
}
