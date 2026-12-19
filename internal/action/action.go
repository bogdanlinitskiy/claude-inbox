// Package action is the config's buttons: a prompt typed into a session, or a shell command run in its folder.
package action

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"syscall"
	"time"
)

const (
	// InputPlaceholder in a send action's text is replaced by what the user typed.
	InputPlaceholder = "{input}"
	// TicketPlaceholder in a preset's title or first message is replaced by the start form's Ticket field.
	TicketPlaceholder = "{ticket}"
	// ScreenshotKey is the page's own Alt+key that attaches the newest screenshot, so no action may take it.
	ScreenshotKey = "i"
	// SuggestPullRequests offers the session ticket's pull requests as the input.
	SuggestPullRequests = "pull_requests"
	// InputEnv carries what the user typed to a run action's command; never spliced into the command itself.
	InputEnv = "INBOX_INPUT"
	// Timeout stops a run action's command and everything it started.
	Timeout = 5 * time.Minute
	// OutputLimit is how much of the end of a command's output is kept.
	OutputLimit = 16 << 10
	// waitDelay: a child left holding the output pipe after the kill does not keep the request open.
	waitDelay = 5 * time.Second
)

// Action is one entry of primary_actions or secondary_actions: exactly one of Send and Run.
type Action struct {
	Label string `json:"label"`
	// Send is typed into the session as a prompt; InputPlaceholder in it is replaced by the input.
	Send string `json:"send,omitempty"`
	// Run is a sh command run in the session's folder; the input is in $INBOX_INPUT.
	Run string `json:"run,omitempty"`
	// Input, when set, is the label of the one-line field the page asks for before acting.
	Input string `json:"input,omitempty"`
	// Confirm makes the page ask for a second click before acting.
	Confirm bool `json:"confirm,omitempty"`
	// Key, one letter, acts with Alt+Key from anywhere on the page, the reply box included.
	Key string `json:"key,omitempty"`
	// Pin keeps a primary action on the bar whatever its use count (the first slots, in list order).
	Pin bool `json:"pin,omitempty"`
	// Suggest names what the input field offers to pick from: SuggestPullRequests.
	Suggest string `json:"suggest,omitempty"`
}

var keyPattern = regexp.MustCompile(`^[a-z]$`)

// Validate refuses an entry that cannot work as written.
func (a Action) Validate() error {
	switch {
	case strings.TrimSpace(a.Label) == "":
		return errors.New("label is empty")
	case (a.Send == "") == (a.Run == ""):
		return errors.New("set exactly one of send and run")
	case a.Run != "" && strings.Contains(a.Run, InputPlaceholder):
		return fmt.Errorf("run does not replace %s; read $%s instead", InputPlaceholder, InputEnv)
	case a.Send != "" && (a.Input != "") != strings.Contains(a.Send, InputPlaceholder):
		return fmt.Errorf("send needs %s exactly when input is set", InputPlaceholder)
	case a.Key != "" && !keyPattern.MatchString(a.Key):
		return errors.New("key must be one lowercase letter, a to z")
	case a.Key == ScreenshotKey:
		return fmt.Errorf("key %q attaches the newest screenshot", ScreenshotKey)
	case a.Suggest != "" && a.Suggest != SuggestPullRequests:
		return fmt.Errorf("suggest can only be %q", SuggestPullRequests)
	case a.Suggest != "" && a.Input == "":
		return errors.New("suggest needs input: it offers what to put in it")
	}
	return nil
}

// Preset is one entry of presets: a kind of session the start form fills in with one click.
type Preset struct {
	Label string `json:"label"`
	// Title and Prompt fill the form's Title and First message; TicketPlaceholder takes its Ticket field, and
	// InputPlaceholder the field Input names.
	Title  string `json:"title,omitempty"`
	Prompt string `json:"prompt,omitempty"`
	// Repo, a repository's name as the form lists it, is picked when set.
	Repo string `json:"repo,omitempty"`
	// Input, when set, is the label of a field the form shows for this preset, e.g. a link.
	Input string `json:"input,omitempty"`
}

// Validate refuses a preset that fills nothing in, or asks for an input it never uses.
func (p Preset) Validate() error {
	uses := strings.Contains(p.Title, InputPlaceholder) || strings.Contains(p.Prompt, InputPlaceholder)
	switch {
	case strings.TrimSpace(p.Label) == "":
		return errors.New("label is empty")
	case p.Title == "" && p.Prompt == "":
		return errors.New("set title, prompt or both")
	case (p.Input != "") != uses:
		return fmt.Errorf("title or prompt needs %s exactly when input is set", InputPlaceholder)
	}
	return nil
}

// Text is the prompt a send action types, with the input in place.
func (a Action) Text(input string) string {
	return strings.ReplaceAll(a.Send, InputPlaceholder, input)
}

// Result is how a run action's command ended.
type Result struct {
	ExitCode int    `json:"exitCode"`
	Output   string `json:"output"`
	// Truncated: Output is only the last OutputLimit bytes.
	Truncated bool `json:"truncated,omitempty"`
	TimedOut  bool `json:"timedOut,omitempty"`
}

// Run runs command with sh in dir and waits for it. A command that fails is a Result with its exit code; the error
// is only for a command that could not start.
func Run(ctx context.Context, dir, command, input string) (Result, error) {
	ctx, cancel := context.WithTimeout(ctx, Timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, "sh", "-c", command)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), InputEnv+"="+input)
	out := &tail{limit: OutputLimit}
	cmd.Stdout = out
	cmd.Stderr = out
	// Its own process group, so the kill reaches what the command started (make, go test …), not only sh.
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
	cmd.WaitDelay = waitDelay
	err := cmd.Run()
	res := Result{Output: string(out.buf), Truncated: out.cut, TimedOut: errors.Is(ctx.Err(), context.DeadlineExceeded)}
	var exit *exec.ExitError
	switch {
	case err == nil:
	case errors.As(err, &exit):
		res.ExitCode = exit.ExitCode()
	case errors.Is(err, exec.ErrWaitDelay):
	default:
		return Result{}, fmt.Errorf("run %q: %w", command, err)
	}
	return res, nil
}

// tail keeps the last limit bytes written to it.
type tail struct {
	buf   []byte
	limit int
	cut   bool
}

func (t *tail) Write(p []byte) (int, error) {
	t.buf = append(t.buf, p...)
	if over := len(t.buf) - t.limit; over > 0 {
		t.buf = append(t.buf[:0], t.buf[over:]...)
		t.cut = true
	}
	return len(p), nil
}
