package session

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bogdanlinitskiy/claude-inbox/internal/answer"
	"github.com/bogdanlinitskiy/claude-inbox/internal/state"
)

const finishedWithQuestions = "Two things:\n1. Keep the old route?\n2. Which port?"

// permission starts a session that asks to run a command and shows the four-entry menu, already read.
func (f *fixture) permission(t *testing.T) Info {
	t.Helper()
	info := f.start(t, "PROJ-1", "")
	f.hook(t, info.ID, askBash("date"))
	f.m.pollEvents()
	f.tmux.screen = readScreen(t, "permission-bash-manual.txt")
	f.m.checkChoices(context.Background())
	got := f.current(t, info.ID)
	require.Len(t, got.State.Choices, 4)
	return got
}

func TestChoicesOfAPermissionAreReadOnceDrawn(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	info := f.start(t, "PROJ-1", "")
	f.hook(t, info.ID, askBash("date"))
	f.tmux.screen = "● Bash(date)\n  Waiting…\n"
	asked := f.current(t, info.ID)
	changes, stop := f.m.Subscribe()
	defer stop()

	f.m.checkChoices(ctx)
	assert.Empty(t, f.current(t, info.ID).State.Choices, "the menu is not drawn yet")

	f.tmux.screen = readScreen(t, "permission-bash-manual.txt")
	f.m.checkChoices(ctx)
	got := f.current(t, info.ID)
	require.Len(t, got.State.Choices, 4)
	assert.Equal(t, "Yes, and switch to auto mode · auto mode handles these prompts for you", got.State.Choices[2].Label)
	assert.Equal(t, asked.State.Seq, got.State.Seq)
	assert.Len(t, changes, 1, "the page hears of it")

	f.tmux.takeCaptures()
	for range 300 {
		f.clock.Advance(2 * time.Second)
		f.m.checkChoices(ctx)
	}
	assert.Less(t, f.tmux.takeCaptures(), 30, "a menu that stays is read ever less often")
}

func TestPickAChoice(t *testing.T) {
	f := newFixture(t)
	info := f.permission(t)
	always := 1

	got, err := f.m.Answer(context.Background(), info.ID, AnswerRequest{Seq: info.State.Seq, Option: &always})

	require.NoError(t, err)
	assert.Equal(t, []string{"2"}, f.tmux.takeSent())
	assert.Equal(t, DeliveryPending, got.Delivery)
}

func TestPickNo(t *testing.T) {
	f := newFixture(t)
	info := f.permission(t)
	no := 3

	_, err := f.m.Answer(context.Background(), info.ID, AnswerRequest{Seq: info.State.Seq, Option: &no})

	require.NoError(t, err)
	assert.Equal(t, []string{"4"}, f.tmux.takeSent())
	assert.Equal(t, state.KindIdle, f.kind(t, info.ID))
}

func TestPickFromAMenuThatChanged(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	info := f.permission(t)
	f.tmux.screen = readScreen(t, "permission-bash-lowercase-footer.txt")
	always := 1

	_, err := f.m.Answer(ctx, info.ID, AnswerRequest{Seq: info.State.Seq, Option: &always})

	require.ErrorIs(t, err, answer.ErrMenuChanged)
	assert.Empty(t, f.tmux.takeSent(), "entry 2 is a No now: no key goes out")
	f.clock.Advance(2 * time.Second)
	f.m.checkChoices(ctx)
	assert.Len(t, f.current(t, info.ID).State.Choices, 2, "the new choices replace the old")
}

func TestTrustWarningIsKept(t *testing.T) {
	f := newFixture(t)
	info := f.start(t, "PROJ-1", "")
	f.tmux.screen = readScreen(t, "trust-prompt-preapproved.txt")
	f.clock.Advance(4 * time.Second)

	f.m.checkTrust(context.Background())

	got := f.current(t, info.ID)
	require.NotNil(t, got.State.Warning)
	assert.Len(t, got.State.Warning.Items, 5)
}

func TestReview(t *testing.T) {
	f := newFixture(t)
	info := f.start(t, "PROJ-1", "")
	f.hook(t, info.ID, map[string]any{"hook_event_name": "Stop", "last_assistant_message": finishedWithQuestions})
	got := f.current(t, info.ID)
	require.True(t, got.State.NeedsYou)

	_, err := f.m.Review(info.ID, got.State.Seq-1)
	require.ErrorIs(t, err, ErrStale)
	_, err = f.m.Review(info.ID, got.State.Seq)
	require.NoError(t, err)

	assert.False(t, f.current(t, info.ID).State.NeedsYou)
	assert.Empty(t, f.tmux.takeSent(), "Claude is told nothing")
}

// A session that waits with questions still shows a menu no hook reports.
func TestScreenIsReadAfterATurnWithQuestions(t *testing.T) {
	f := newFixture(t)
	info := f.start(t, "PROJ-1", "")
	f.hook(t, info.ID, map[string]any{"hook_event_name": "Stop", "last_assistant_message": finishedWithQuestions})
	f.m.pollEvents()
	f.tmux.screen = screenMenu

	f.clock.Advance(3 * time.Second)
	f.m.checkScreens(context.Background())

	assert.True(t, f.current(t, info.ID).State.FromScreen)
}

func TestWorkersQuestionsAreTheCoordinators(t *testing.T) {
	f, coordinator, worker := groupFixture(t)
	for _, id := range []string{coordinator.ID, worker.ID} {
		f.hook(t, id, map[string]any{"hook_event_name": "Stop", "last_assistant_message": finishedWithQuestions})
	}
	assert.True(t, f.current(t, coordinator.ID).State.NeedsYou)
	assert.False(t, f.current(t, worker.ID).State.NeedsYou)

	f.hook(t, worker.ID, map[string]any{"hook_event_name": "UserPromptSubmit", "prompt": "Go on"})
	f.hook(t, worker.ID, map[string]any{"hook_event_name": "StopFailure", "last_assistant_message": "Please run /login"})
	assert.True(t, f.current(t, worker.ID).State.NeedsYou, "an error is the user's")
}
