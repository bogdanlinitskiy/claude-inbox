package gitdiff

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestParsePulls(t *testing.T) {
	data := []byte(`[{"number":412,"repository":{"name":"auth","nameWithOwner":"acme/auth"},"state":"merged",
		"title":"PROJ-12: rotate keys","updatedAt":"2026-12-14T09:52:04Z"}]`)

	pulls, err := parsePulls(data)

	require.NoError(t, err)
	assert.Equal(t, []Pull{{Ref: "acme/auth#412", Title: "PROJ-12: rotate keys", State: "merged", UpdatedAt: "2026-12-14 09:52:04"}}, pulls)
}

func TestParsePullsRefusesOtherOutput(t *testing.T) {
	_, err := parsePulls([]byte("gh: not logged in"))

	require.Error(t, err)
}
