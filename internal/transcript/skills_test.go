package transcript

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func listing(t *testing.T, initial bool, content string, names ...string) string {
	t.Helper()
	return jsonLine(t, map[string]any{"type": "attachment", "attachment": map[string]any{
		"type": "skill_listing", "content": content, "names": names, "isInitial": initial,
	}})
}

func TestReadSkillsFollowsTheListings(t *testing.T) {
	root, id := t.TempDir(), "11111111-2222-3333-4444-555555555555"
	write(t, root, "-repo", id, time.Now(),
		listing(t, true, "- gone: Only in the first list", "gone"),
		listing(t, true, "- docs:write: Write: a doc\n- one thing it does\n- rules (own-name): Rules\n- bare", "docs:write", "rules", "bare"),
		userLine(t, "what is a skill_listing?", false),
		listing(t, false, "- late: Added later\n- bare: Now described", "late", "bare"),
	)

	got, err := ReadSkills(root, id)

	require.NoError(t, err)
	assert.Equal(t, []Skill{
		{Name: "docs:write", Description: "Write: a doc"}, {Name: "rules", Description: "Rules"},
		{Name: "bare", Description: "Now described"}, {Name: "late", Description: "Added later"},
	}, got)

	_, err = ReadSkills(root, "99999999-2222-3333-4444-555555555555")
	require.ErrorIs(t, err, ErrNotFound)
}
