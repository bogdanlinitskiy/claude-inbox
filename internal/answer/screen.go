package answer

import (
	"errors"
	"strconv"
	"strings"

	"github.com/bogdanlinitskiy/claude-inbox/internal/state"
)

// The screen text and patterns this file matches on are in wording.go.
var ErrNoMenuOnScreen = errors.New("no permission menu with a No entry on screen")

// NoOptionNumber reads the number of the "No" entry of the permission menu on screen. Only lines after the last
// "Do you want to …" question count, so older output above the menu cannot match.
func NoOptionNumber(screen string) (int, error) {
	lines := strings.Split(screen, "\n")
	start := -1
	for i, line := range lines {
		if strings.Contains(line, permissionQuestion) {
			start = i
		}
	}
	if start < 0 {
		return 0, ErrNoMenuOnScreen
	}
	for _, line := range lines[start+1:] {
		if m := noEntry.FindStringSubmatch(line); m != nil {
			return strconv.Atoi(m[1])
		}
	}
	return 0, ErrNoMenuOnScreen
}

// InputHolds reports whether text is still in the input box. Past prompts in the scrollback start with the same mark,
// so only the last one right under a rule counts. A long text wraps, so the box's first line may be its beginning.
func InputHolds(screen, text string) bool {
	lines := strings.Split(strings.ReplaceAll(screen, "\r", ""), "\n")
	for i := len(lines) - 1; i > 0; i-- {
		m := inputLine.FindStringSubmatch(lines[i])
		if m == nil || !inputRule.MatchString(lines[i-1]) {
			continue
		}
		typed := strings.TrimSpace(strings.ReplaceAll(m[1], "\u00a0", " "))
		return typed != "" && strings.HasPrefix(text, typed)
	}
	return false
}

// IsTrustPrompt reports whether Claude Code is asking whether to trust the folder, which it does before any hook.
func IsTrustPrompt(screen string) bool {
	return strings.Contains(screen, trustQuestion)
}

// TrustWarning reads what Claude Code warns about on the trust screen: the permissions the folder's own settings
// already give. nil when it warns about nothing. The screen cuts a long list, so its last item may end in "…".
func TrustWarning(screen string) *state.Warning {
	_, after, ok := strings.Cut(strings.ReplaceAll(screen, "\r", ""), warningMark)
	if !ok {
		return nil
	}
	var words []string
	for _, line := range strings.Split(after, "\n") {
		if separatorLine.MatchString(line) {
			break
		}
		words = append(words, strings.Fields(line)...)
	}
	text, _, _ := strings.Cut(strings.Join(words, " "), warningEnd)
	head, list, _ := strings.Cut(strings.TrimSpace(text), ": ")
	if head == "" {
		return nil
	}
	return &state.Warning{Text: strings.TrimSuffix(head, ":"), Items: splitList(list)}
}

// splitList splits "a, b(x, y), and c" at the commas outside brackets.
func splitList(list string) []string {
	var items []string
	depth, start := 0, 0
	add := func(item string) {
		if item = strings.TrimPrefix(strings.TrimSpace(item), "and "); item != "" {
			items = append(items, item)
		}
	}
	for i, r := range list {
		switch {
		case r == '(':
			depth++
		case r == ')':
			depth--
		case r == ',' && depth <= 0:
			add(list[start:i])
			start = i + 1
		}
	}
	add(list[start:])
	return items
}

// PermissionWarning reads what Claude Code says between the command and the question of a permission menu, such
// as a part of the command it could not check. nil when it says nothing there.
func PermissionWarning(screen string) *state.Warning {
	lines := strings.Split(strings.ReplaceAll(screen, "\r", ""), "\n")
	rule, question := -1, -1
	for i, line := range lines {
		switch {
		case commandRule.MatchString(line):
			rule = i
		case strings.Contains(line, permissionQuestion):
			question = i
		}
	}
	if rule < 0 || question < rule {
		return nil
	}
	var said []string
	for _, line := range lines[rule+1 : question] {
		if line = strings.TrimSpace(line); line != "" && !strings.HasPrefix(line, terminalHint) {
			said = append(said, line)
		}
	}
	if len(said) == 0 {
		return nil
	}
	return &state.Warning{Text: said[0], Items: said[1:]}
}
