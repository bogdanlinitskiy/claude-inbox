package session

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const inputRule = "────────────────────"

func TestSlashCommandWithoutAHookCountsAsSentOnceItLeftTheInput(t *testing.T) {
	f := newFixture(t)
	info := f.start(t, "PROJ-1", "")
	ctx := context.Background()
	_, err := f.m.Message(ctx, info.ID, "/clear")
	require.NoError(t, err)
	f.tmux.takeSent()
	f.tmux.screen = "❯ /clear\n  ⎿  (no content)\n\n" + inputRule + "\n❯ \n" + inputRule

	f.clock.Advance(4 * time.Second)
	f.m.checkPending(ctx)

	assert.Empty(t, f.tmux.takeSent(), "Enter could pick something on the screen the command opened")
	assert.Equal(t, DeliveryNone, f.current(t, info.ID).Delivery)
}

func TestSlashCommandStillInTheInputGetsAnotherEnter(t *testing.T) {
	f := newFixture(t)
	info := f.start(t, "PROJ-1", "")
	ctx := context.Background()
	_, err := f.m.Message(ctx, info.ID, "/model opus")
	require.NoError(t, err)
	f.tmux.takeSent()
	f.tmux.screen = inputRule + "\n❯ /model opus\n" + inputRule

	f.clock.Advance(4 * time.Second)
	f.m.checkPending(ctx)
	assert.Equal(t, []string{keyEnter}, f.tmux.takeSent())
	assert.Equal(t, DeliveryPending, f.current(t, info.ID).Delivery)

	f.clock.Advance(4 * time.Second)
	f.m.checkPending(ctx)
	assert.Empty(t, f.tmux.takeSent())
	assert.Equal(t, DeliveryFailed, f.current(t, info.ID).Delivery)
}

func TestSuggestionsForASessionAndAFolder(t *testing.T) {
	f := newFixture(t)
	info := f.start(t, "PROJ-1", "")
	require.NoError(t, os.WriteFile(filepath.Join(f.repo, "main.go"), nil, 0o600))
	command := filepath.Join(f.repo, ".claude", "commands", "deploy.md")
	require.NoError(t, os.MkdirAll(filepath.Dir(command), 0o755))
	require.NoError(t, os.WriteFile(command, []byte("Deploy it"), 0o600))

	for _, p := range []Place{{Session: info.ID}, {Dir: f.repo}} {
		list, err := f.m.Commands(p)
		require.NoError(t, err)
		assert.Equal(t, "deploy", list[0].Name)
		files, err := f.m.Files(context.Background(), p, "main")
		require.NoError(t, err)
		assert.Equal(t, []string{"main.go"}, files)
	}

	_, err := f.m.Files(context.Background(), Place{Dir: t.TempDir()}, "")
	require.ErrorIs(t, err, ErrInvalidRepo)
	_, err = f.m.Commands(Place{Session: "unknown1"})
	require.ErrorIs(t, err, ErrNotFound)
}
