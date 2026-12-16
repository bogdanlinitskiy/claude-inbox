package answer

import "regexp"

// This file is everything the app knows about how Claude Code words and draws its screen. Nothing else in the
// package matches on screen text, so when a Claude Code release changes its output, this is the only file to
// re-read.
//
// None of it is guessed: each pattern is matched against a recorded screen in testdata/screens, and those
// fixtures are what fails first when the wording moves. Re-capture them, then fix what the tests point at.
//
// Where the screen is wrong, the cost is silent: Deny picks the wrong entry or refuses, the trust question goes
// unnoticed, and menus no hook reports stop being read. The app does not fall over, it just stops helping.

const (
	// menuFooter ends every menu Claude Code draws ("Esc to cancel · Tab to amend", "Enter to select · … · Esc to
	// cancel"; newer releases write it in lower case, "tab to amend · … · esc to cancel", so it is matched in lower
	// case). A menu needs it: a past prompt written as a numbered list shows as "❯ 1. …" in the scrollback too, but
	// with no footer under it.
	menuFooter = "esc to cancel"

	// permissionQuestion opens a permission menu, in several wordings: "proceed?" (Bash), "make this edit to
	// <file>?" (Edit), "allow Claude to fetch this content?" (WebFetch).
	permissionQuestion = "Do you want to "

	// trustQuestion is the folder-trust screen, which Claude Code shows before any hook can fire.
	trustQuestion = "Is this a project you created or one you trust?"

	// warningMark opens the warning on the trust screen about what the folder's settings already allow, and
	// warningEnd the sentence that closes it ("These will apply without asking. Only proceed if …").
	warningMark = "⚠"
	warningEnd  = "These will apply "

	// terminalHint opens a line that names a command to type in the terminal ("/permissions to let auto mode …").
	terminalHint = "/"
)

var (
	// selectedEntry is the entry the cursor is on: "❯ 1. Yes". The prompt line of an idle session is "❯" followed
	// by a no-break space, so a digit typed there ("❯ 1") never matches: it has no dot.
	selectedEntry = regexp.MustCompile(`^[\s\x{00a0}]*❯[\s\x{00a0}]*(\d+)\.\s+(\S.*)$`)

	// menuEntry is any numbered entry, selected or not.
	menuEntry = regexp.MustCompile(`^[\s\x{00a0}]*(?:❯[\s\x{00a0}]*)?(\d+)\.\s+(\S.*)$`)

	// separatorLine is a rule or a blank line between entries, which never carries a label.
	separatorLine = regexp.MustCompile(`^[\s\x{00a0}─━╌┄═-]*$`)

	// commandRule is the dashed rule Claude Code draws above and below the command a permission is about. What it
	// warns about stands between the second rule and the question.
	commandRule = regexp.MustCompile(`^[\s\x{00a0}]*╌{3,}[\s\x{00a0}]*$`)

	// inputRule is the rule above the input box; a session's name can stand in it. inputLine is the box's first line.
	inputRule = regexp.MustCompile(`^[\s\x{00a0}]*─{3,}`)
	inputLine = regexp.MustCompile(`^[\s\x{00a0}]*❯[\s\x{00a0}]*(.*)$`)

	// openMention is a file mention at the end of a prompt, @path or @"a path".
	openMention = regexp.MustCompile(`(?:^|\s)@(?:\S*|"[^"]*")$`)

	// scrollHint stands under a menu in a terminal too low for it: "↑ 2 more lines".
	scrollHint = regexp.MustCompile(`^[\s\x{00a0}]*[↑↓]\s+\d+ more lines?`)

	// noLabel is the label of a menu's No entry; noEntry below is its whole line.
	noLabel = regexp.MustCompile(`^No(?:$|,)`)

	// noEntry is "   4. No" or "❯ 4. No", optionally followed by ", and tell Claude …" in other Claude Code
	// versions. Deny reads its number off the screen, because the number moves with the permission mode.
	noEntry = regexp.MustCompile(`^\s*(?:❯\s*)?(\d+)\.\s+No(?:\s*$|,)`)
)
