// Package state turns a session's event records into its current state. Apply is pure: replaying the same
// records always gives the same state, which is how the app recovers after a restart.
package state

import (
	"encoding/json"
	"strings"
	"time"

	"github.com/bogdanlinitskiy/claude-inbox/internal/store"
)

type Kind string

const (
	KindTrust      Kind = "trust"
	KindIdle       Kind = "idle"
	KindWorking    Kind = "working"
	KindQuestion   Kind = "question"
	KindPermission Kind = "permission"
	KindDone       Kind = "done"
	KindEnded      Kind = "ended"
	KindUnknown    Kind = "unknown"
)

// App events, recorded by the app for things no hook reports.
const (
	EventTrustPrompt = "trust_prompt"
	EventInterrupt   = "interrupt"
	EventDenied      = "denied"
	EventPaneGone    = "pane_gone"
	EventClosed      = "closed"
	// EventProcessGone: the claude process of a discovered session no longer runs.
	EventProcessGone = "process_gone"
	// EventScreenPrompt: a menu no hook reported is on the screen; the payload is that menu as a Question.
	EventScreenPrompt = "screen_prompt"
	// EventScreenPromptGone: that menu left the screen without an answer from the app; the payload is SeqPayload.
	EventScreenPromptGone = "screen_prompt_gone"
	// EventAnswered: an answer from the app took the menu off the screen before any hook said so, as Allow does for
	// a long command; the payload is SeqPayload.
	EventAnswered = "answered"
	// EventStalled: a working session of a group has fired no hook for a while; it may have lost its connection,
	// which no hook reports. The payload is SeqPayload.
	EventStalled = "stalled"
	// EventPermissionChoices: the entries of the permission menu on the screen, which no hook reports; the payload
	// is ChoicesPayload. It adds to the state the hook gave, so Seq stays: an answer chosen meanwhile is not stale.
	EventPermissionChoices = "permission_choices"
	// EventReviewed: the user marked a finished turn as done, so it stops waiting on them; the payload is SeqPayload.
	EventReviewed = "reviewed"
)

// SeqPayload names the state an app event is about. The event changes nothing once the session has moved on, so
// it cannot touch what the session asks next.
type SeqPayload struct {
	Seq int `json:"seq"`
}

// ChoicesPayload is the permission menu the session with Seq shows, and what Claude Code warns about above it.
type ChoicesPayload struct {
	Seq     int      `json:"seq"`
	Choices []Option `json:"choices"`
	Warning *Warning `json:"warning,omitempty"`
}

// TrustPayload is what Claude Code warns about on the trust screen. Events from before it was read have none.
type TrustPayload struct {
	Warning *Warning `json:"warning,omitempty"`
}

const (
	hookSessionStart       = "SessionStart"
	hookSessionEnd         = "SessionEnd"
	hookUserPromptSubmit   = "UserPromptSubmit"
	hookPreToolUse         = "PreToolUse"
	hookPostToolUse        = "PostToolUse"
	hookPostToolUseFailure = "PostToolUseFailure"
	hookPermissionRequest  = "PermissionRequest"
	hookPermissionDenied   = "PermissionDenied"
	hookStop               = "Stop"
	hookStopFailure        = "StopFailure"

	endReasonClear  = "clear"
	endReasonResume = "resume"

	toolAskUserQuestion = "AskUserQuestion"
	toolBash            = "Bash"

	maxDetailLength = 300
)

type Option struct {
	Label       string `json:"label"`
	Description string `json:"description"`
}

type Question struct {
	Question    string   `json:"question"`
	Header      string   `json:"header"`
	Options     []Option `json:"options"`
	MultiSelect bool     `json:"multiSelect"`
}

// Permission describes what a session asks to be allowed to do. Detail is the Bash command, or the most telling
// field of another tool's input (a file path, a URL), or that input as JSON.
type Permission struct {
	Tool        string `json:"tool"`
	Detail      string `json:"detail"`
	Description string `json:"description"`
}

// Call is one tool call: the tool, its most telling field (as Permission.Detail) and what it is for, in Claude's
// words, when the tool takes a description (Bash does).
type Call struct {
	Tool        string `json:"tool"`
	Detail      string `json:"detail"`
	Description string `json:"description,omitempty"`
}

// Warning is what Claude Code itself warns about next to a prompt, read off the screen.
type Warning struct {
	Text  string   `json:"text"`
	Items []string `json:"items,omitempty"`
}

type Session struct {
	Kind            Kind
	Since           time.Time
	Seq             int
	ClaudeSessionID string
	PermissionMode  string
	Activity        string
	// Command is the Bash command that runs, when Activity is about one.
	Command string
	// Description is what the running call is for, in Claude's words, when it gave one.
	Description string
	// Last is the call that finished last, while the session works on to the next: what it did between two steps.
	Last       *Call
	Questions  []Question
	Permission *Permission
	// Choices are the entries of the permission menu, numbered from 1, once they were read off the screen.
	Choices []Option
	// Warning is what Claude Code warns about next to a permission or on the trust screen.
	Warning     *Warning
	LastMessage string
	Failed      bool
	// Reviewed: the user marked this finished turn as done.
	Reviewed bool
	// FromScreen: the question was read from the screen; no hook reported it.
	FromScreen bool
	// Stalled: the session is working but has been silent too long. The next event of any kind clears it.
	Stalled bool
	// beforeScreen is the state to go back to once the question read from the screen is gone.
	beforeScreen *Session
}

// New is the state of a session the app has just started, before Claude Code reports anything.
func New(startedAt time.Time) Session {
	return Session{Kind: KindIdle, Since: startedAt}
}

// Blocked reports whether the session cannot go on without the user: a menu is on its screen, or it went silent.
func (s Session) Blocked() bool {
	return s.Kind == KindTrust || s.Kind == KindQuestion || s.Kind == KindPermission || s.Stalled
}

// NeedsYou reports whether the session waits on the user: it is blocked, or its turn ended on an error or with
// questions and the user has not marked it as done.
func (s Session) NeedsYou() bool {
	return s.Blocked() || (s.Kind == KindDone && !s.Reviewed && (s.Failed || len(s.points()) > 0))
}

type payload struct {
	HookEventName        string          `json:"hook_event_name"`
	SessionID            string          `json:"session_id"`
	AgentID              string          `json:"agent_id"`
	PermissionMode       string          `json:"permission_mode"`
	ToolName             string          `json:"tool_name"`
	ToolInput            json.RawMessage `json:"tool_input"`
	LastAssistantMessage string          `json:"last_assistant_message"`
	Reason               string          `json:"reason"`
}

// IsMainHook reports whether rec is a hook event of the session itself, not of an internal agent. Any such event
// after a send proves Claude Code reacted to it.
func IsMainHook(rec store.Record) bool {
	if rec.Source != store.SourceHook || len(rec.Payload) == 0 {
		return false
	}
	var p payload
	return json.Unmarshal(rec.Payload, &p) == nil && p.HookEventName != "" && p.AgentID == ""
}

// Apply returns the state after rec. Seq goes up by one whenever anything visible changes, so an answer can be
// checked against the state the user saw.
func Apply(s Session, rec store.Record) Session {
	next := s
	switch rec.Source {
	case store.SourceApp:
		next = applyAppEvent(s, rec)
	case store.SourceHook:
		next = applyHook(s, rec)
	}
	if next.Kind != s.Kind {
		next.Since = rec.TS
	}
	if !sameVisibleState(s, next) {
		next.Seq = s.Seq + 1
	}
	return next
}

func applyAppEvent(s Session, rec store.Record) Session {
	switch rec.Event {
	case EventTrustPrompt:
		next := become(s, KindTrust)
		var p TrustPayload
		if len(rec.Payload) > 0 && json.Unmarshal(rec.Payload, &p) == nil {
			next.Warning = p.Warning
		}
		return next
	case EventPermissionChoices:
		var p ChoicesPayload
		if s.Kind != KindPermission || json.Unmarshal(rec.Payload, &p) != nil || p.Seq != s.Seq {
			return s
		}
		s.Choices, s.Warning = p.Choices, p.Warning
		return s
	case EventReviewed:
		if !forSeq(s, rec) || s.Kind != KindDone {
			return s
		}
		s.Reviewed = true
		return s
	case EventInterrupt, EventDenied:
		if s.Kind == KindEnded {
			return s
		}
		return become(s, KindIdle)
	case EventPaneGone, EventClosed, EventProcessGone:
		return become(s, KindEnded)
	case EventScreenPrompt:
		return screenPrompt(s, rec)
	case EventScreenPromptGone:
		if !forSeq(s, rec) {
			return s
		}
		return leaveScreenPrompt(s)
	case EventAnswered:
		if !forSeq(s, rec) {
			return s
		}
		return answered(s)
	case EventStalled:
		if !forSeq(s, rec) || s.Kind != KindWorking {
			return s
		}
		s.Stalled = true
		return s
	default:
		return s
	}
}

func forSeq(s Session, rec store.Record) bool {
	var p SeqPayload
	return json.Unmarshal(rec.Payload, &p) == nil && p.Seq == s.Seq
}

// screenPrompt shows a menu read from the screen as a question, unless a hook already reported what the session
// waits on.
func screenPrompt(s Session, rec store.Record) Session {
	var q Question
	if s.Kind == KindEnded || (s.Blocked() && !s.FromScreen) || json.Unmarshal(rec.Payload, &q) != nil || len(q.Options) == 0 {
		return s
	}
	before := s
	if s.FromScreen {
		before = *s.beforeScreen
	}
	next := become(s, KindQuestion)
	next.Questions = []Question{q}
	next.FromScreen = true
	next.beforeScreen = &before
	return next
}

func leaveScreenPrompt(s Session) Session {
	if !s.FromScreen {
		return s
	}
	back := *s.beforeScreen
	back.Seq = s.Seq
	back.PermissionMode = s.PermissionMode
	return back
}

// answered is where an answer from the app leads when no hook reports it: Claude works on after a question or a
// permission, and starts after the trust screen.
func answered(s Session) Session {
	switch {
	case s.FromScreen:
		return leaveScreenPrompt(s)
	case s.Kind == KindQuestion, s.Kind == KindPermission:
		return become(s, KindWorking)
	case s.Kind == KindTrust:
		return become(s, KindIdle)
	default:
		return s
	}
}

func applyHook(s Session, rec store.Record) Session {
	var p payload
	if len(rec.Payload) == 0 || json.Unmarshal(rec.Payload, &p) != nil {
		return s
	}
	// Internal agents and subagents fire hooks in the same session; they never change what the session waits on.
	if p.AgentID != "" {
		return s
	}
	if p.HookEventName == hookSessionStart {
		next := become(s, KindIdle)
		next.ClaudeSessionID = p.SessionID
		next.PermissionMode = p.PermissionMode
		return next
	}
	if s.Kind == KindEnded {
		return s
	}
	if p.PermissionMode != "" {
		s.PermissionMode = p.PermissionMode
	}

	switch p.HookEventName {
	case hookUserPromptSubmit:
		// A prompt queued while Claude works does not stop the tool that runs.
		if s.Kind == KindWorking {
			s.Stalled = false
			return s
		}
		return become(s, KindWorking)
	case hookPostToolUse, hookPostToolUseFailure, hookPermissionDenied:
		next := become(s, KindWorking)
		next.Last = callOf(p)
		return next
	case hookPreToolUse:
		next := become(s, KindWorking)
		next.Activity = activityOf(p)
		next.Command = commandOf(p)
		if c := callOf(p); c != nil {
			next.Description = c.Description
		}
		return next
	case hookPermissionRequest:
		return permissionRequest(s, p)
	case hookStop:
		next := become(s, KindDone)
		next.LastMessage = p.LastAssistantMessage
		return next
	case hookStopFailure:
		next := become(s, KindDone)
		next.LastMessage = p.LastAssistantMessage
		next.Failed = true
		return next
	case hookSessionEnd:
		// /clear and /resume end one conversation and start the next in the same process, tens of ms later; ending
		// the session on the first half would archive it between two polls while it keeps running.
		if p.Reason == endReasonClear || p.Reason == endReasonResume {
			return s
		}
		return become(s, KindEnded)
	default:
		return s
	}
}

func permissionRequest(s Session, p payload) Session {
	if p.ToolName == toolAskUserQuestion {
		var input struct {
			Questions []Question `json:"questions"`
		}
		if json.Unmarshal(p.ToolInput, &input) != nil || len(input.Questions) == 0 {
			return become(s, KindUnknown)
		}
		next := become(s, KindQuestion)
		next.Questions = input.Questions
		return next
	}
	var input map[string]any
	if json.Unmarshal(p.ToolInput, &input) != nil {
		return become(s, KindUnknown)
	}
	next := become(s, KindPermission)
	description, _ := input["description"].(string)
	next.Permission = &Permission{Tool: p.ToolName, Detail: detailOf(p.ToolName, input, p.ToolInput), Description: description}
	return next
}

// become switches to kind and drops everything that belonged to the previous kind. Since is set by Apply.
func become(s Session, kind Kind) Session {
	return Session{
		Kind:            kind,
		Since:           s.Since,
		Seq:             s.Seq,
		ClaudeSessionID: s.ClaudeSessionID,
		PermissionMode:  s.PermissionMode,
	}
}

func activityOf(p payload) string {
	var input map[string]any
	if json.Unmarshal(p.ToolInput, &input) != nil {
		return p.ToolName
	}
	if description, ok := input["description"].(string); ok && description != "" {
		return p.ToolName + ": " + description
	}
	if p.ToolName == toolBash {
		if command, ok := input["command"].(string); ok {
			return p.ToolName + ": " + truncate(command)
		}
	}
	return p.ToolName
}

// callOf is the call a tool hook reports; nil without one.
func callOf(p payload) *Call {
	var input map[string]any
	if p.ToolName == "" || json.Unmarshal(p.ToolInput, &input) != nil {
		return nil
	}
	description, _ := input["description"].(string)
	return &Call{Tool: p.ToolName, Detail: detailOf(p.ToolName, input, p.ToolInput), Description: truncate(description)}
}

// commandOf is the command of a Bash call on one line; "" for any other tool.
func commandOf(p payload) string {
	var input struct {
		Command string `json:"command"`
	}
	if p.ToolName != toolBash || json.Unmarshal(p.ToolInput, &input) != nil {
		return ""
	}
	return truncate(strings.Join(strings.Fields(input.Command), " "))
}

func detailOf(tool string, input map[string]any, raw json.RawMessage) string {
	keys := []string{"file_path", "url", "path", "pattern"}
	if tool == toolBash {
		keys = []string{"command"}
	}
	for _, key := range keys {
		if value, ok := input[key].(string); ok && value != "" {
			return truncate(value)
		}
	}
	return truncate(string(raw))
}

func truncate(text string) string {
	runes := []rune(text)
	if len(runes) <= maxDetailLength {
		return text
	}
	return string(runes[:maxDetailLength]) + "…"
}

func sameVisibleState(a, b Session) bool {
	if a.Kind != b.Kind || a.Activity != b.Activity || a.LastMessage != b.LastMessage || a.Failed != b.Failed ||
		a.PermissionMode != b.PermissionMode || a.ClaudeSessionID != b.ClaudeSessionID || a.FromScreen != b.FromScreen ||
		a.Stalled != b.Stalled || a.Command != b.Command || a.Description != b.Description || a.Reviewed != b.Reviewed {
		return false
	}
	if (a.Last == nil) != (b.Last == nil) || (a.Last != nil && *a.Last != *b.Last) {
		return false
	}
	if (a.Permission == nil) != (b.Permission == nil) || (a.Permission != nil && *a.Permission != *b.Permission) {
		return false
	}
	return sameQuestions(a.Questions, b.Questions)
}

func sameQuestions(a, b []Question) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i].Question != b[i].Question || a[i].Header != b[i].Header || a[i].MultiSelect != b[i].MultiSelect ||
			len(a[i].Options) != len(b[i].Options) {
			return false
		}
		for j := range a[i].Options {
			if a[i].Options[j] != b[i].Options[j] {
				return false
			}
		}
	}
	return true
}
