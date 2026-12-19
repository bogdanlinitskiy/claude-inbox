# Using the app

Start it and open the link it prints:

```bash
claude-inbox serve
```

`--open` opens it in the default browser. The link is also saved to `~/.local/state/claude-inbox/serve.url`, so
another local tool can open the app without the printed link.

## The list

The blocks, always in this order:

- **Needs you** — a session waiting on a question, a permission or a folder it does not trust, one that stopped with
  an error, and one whose last reply ends with two or more numbered questions. The row says which, then the
  question, the error, or what the command Claude wants to run is for (the command itself when Claude gave no
  description). **Mark as done** in the session moves a stopped or
  finished one to Done without sending Claude anything.
- **Pinned** — the sessions you pinned with **Pin to top** in the session menu, whatever their state. A pinned session that needs you shows under Needs you until it is answered. **Unpin** puts it back
  in its state block. A session of a group stays in its group and has no Pin.
- **Groups** — one block per group of sessions started together (see
  [Several repositories at once](#several-repositories-at-once)).
- **Working** — Claude is busy. The row says what the command it runs is for, in Claude's words (the command itself
  when it gave none), or what else it is doing; between two steps, the last thing it did ("Last: wrote progress.md").
- **Done** — finished, with the last message.
- **Idle** — waiting for a new prompt.

A group's sessions stay in its block whatever their state. Each row is named by its ticket when the sessions have
different ones, else by its repository. A worker that finishes with questions asks its coordinator, not you, so it
does not count as needing you; one that stops with an error does. The group's header shows
the ticket, the title, the branch and how its sessions are split across the states. While one of them needs you,
the header turns amber and the group moves above the other groups. Click the header to fold the group; a folded
header still turns amber.

A row is two lines: the title, the repository and how long it has been in its state, then what it waits on, runs or
said last. The icon in front has the shape and the colour of its state, as the heading of the block does; a row that
needs you is tinted amber, one that stopped with an error red. The branch is in the session menu, and in the tooltip
of the repository.

Sessions whose branch holds the same ticket id sit together inside their block. Click the ticket chip on a row, or
press <kbd>t</kbd>, to narrow the list to that ticket and see how its sessions are split across the three states;
press <kbd>t</kbd> again, or **Show all**, to clear it. Which id counts as a ticket is set by `ticket_pattern`, see
[configuration.md](configuration.md).

## Searching

**Search** at the top of the list, or <kbd>Ctrl</kbd>+<kbd>K</kbd> from anywhere, the terminal included, finds in one
box: the sessions (by title, repository, ticket, branch or what they wait on), past conversations, your own actions
for the open session, New session in a repository, the open session's tabs and menu, and the settings.
<kbd>↑</kbd> <kbd>↓</kbd> move, <kbd>Enter</kbd> opens or does it, <kbd>Esc</kbd> closes. An action that asks first
still asks.

## Answering

The reply box under the open session changes with its state:

| State | What you get |
|---|---|
| Question | The options Claude offered, and free text |
| Permission | Every choice Claude Code offers, such as Allow once, Always allow, or Deny, and free text that denies and says what to do instead |
| Untrusted folder | Trust / Don't trust |
| Working | A message box (Claude reads it after the current step); **Stop** sits in the session's header, next to Working |
| Idle or finished | A message box |
| Stopped with an error | The error, **Mark as done**, and a message box |

A permission and an untrusted folder also show what Claude Code itself warns about: a part of the command it could
not check, or the permissions the folder's own settings already give without asking. The choices and the warnings
are read from the session's terminal, so they show for sessions in tmux; until the app has read them, a moment
after the question, a permission has Allow once and Deny. A very long list of permissions is cut by Claude Code's
own screen and ends in "…".

An option, a permission, and an answer in your own words:

![Answering a question with one of its options](media/answer-option.gif)

![Allowing a command Claude asks to run](media/answer-permission.gif)

![Answering a question in your own words](media/answer-text.gif)

When a finished turn ends with two or more numbered questions, the reply box shows them one per row: Yes, No or
Later, and a note. **Send answers** types them as one message, one line a point (`1 = yes`, `2 = no: keep it`); a
point you leave blank is left out.

With `screenshots` set ([configuration.md](configuration.md)), the camera button next to Send (<kbd>Alt</kbd>+<kbd>I</kbd>)
attaches the newest image of that folder to your next message; the message carries its path, so the session opens
the file itself. The first message of a new session takes one the same way, in New session and on the start screen.

Your own buttons, the five you use most, sit under the reply box and in **Actions** of the session menu, see [actions.md](actions.md). While a session
waits on a choice, the ones under the reply box step aside.

Answers are typed into the session's tmux pane, so Claude sees exactly what it would see from the keyboard.

### Questions read from the screen

Claude Code asks some things without reporting them to the app: a new MCP server, a usage limit, and other
prompts that reach the terminal with no hook behind them. For a session that runs in tmux, the app reads the
screen every couple of seconds while it is quiet, and shows a numbered menu it finds there as a question marked
**read from the screen**. Answer it like any other.

Such a question is read from the terminal rather than reported, so it carries less than a normal one: the
options as they are written on the screen, and no description of the tool behind them. If the menu disappears
because you answered it in the terminal instead, the row goes back to what it showed before.

## Tabs

A session opens on Terminal; one outside tmux has none, and opens on Conversation.

- **Terminal** — the session's live tmux pane: readable, scrollable and typeable, for anything the app's own
  controls don't cover. A URL in it opens in a new browser tab when clicked.
- **Conversation** — what you and Claude said, as text, read from Claude Code's own transcript and kept up to date. The
  commands and file reads between two messages are folded into one line; click it to see each with its output. The
  command running now says what it is for, and opens to the command. A very long conversation shows its last part.
  Point at a line of Claude's reply (a paragraph, a list item or a table row) and a quote button appears beside it;
  it adds `> that line` to the message box under what you already typed, so you can answer right below it.
- **Changes** — `git diff` against the merge base with the repository's default branch, including uncommitted and
  untracked files. Its buttons:
  - **Commit N files** — asks for a message (it starts with the branch name) and commits exactly the files that are
    uncommitted, untracked ones included, with `git commit -- <paths>`. Refused while Claude is working.
  - **Push** — `git push --set-upstream origin HEAD`, never forced.
  - **Open PR** — pushes, then opens the branch's pull request in a new tab: the open one, or a new draft that `gh`
    fills from the commits. Shown only when `gh` is installed.

  Push and Open PR are not offered on the default branch or a detached HEAD. A rejected hook or push shows git's
  own output.
- **Group** — only for a session of a group: the group's sessions with their state (click one to open it), and
  the messages they sent each other. **Close group** there closes all of them at once (click twice); the worktrees
  and branches stay.

![The Terminal tab, then the session's change in the Changes tab](media/tabs.gif)

What a session waits on you for, and the message box, stay under whichever tab is open.

## Commands and files in a message

Type <kbd>/</kbd> at the start of a message for the commands Claude Code has in that session, each with what it does
and where it comes from: the project, your own skills and commands, a plugin, or Claude Code itself. Type <kbd>@</kbd>
for the files and folders of the session's folder; files git ignores are left out. Keep typing to narrow the list.
<kbd>↑</kbd> <kbd>↓</kbd> move, <kbd>Enter</kbd> or <kbd>Tab</kbd> fills the name in, <kbd>Esc</kbd> closes the list.
Nothing is sent until you press <kbd>Enter</kbd> again or **Send**. It works the same in the first message of a new
session.

A command whose answer shows only in the terminal, such as `/model` or `/usage`, opens the Terminal tab once it is sent.
The skills that come with Claude Code are listed after a session's first message. Commands of MCP servers are not
listed; typed in full, they work.

**Full screen** in the header, or <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd>, puts the session's terminal over the
whole page. **Leave a margin** keeps the page visible around it, **Fill the monitor** takes the whole screen, and
**Exit** or the same keys bring the page back. <kbd>Esc</kbd> does not: it goes to Claude.

The **…** menu in the header holds Rename, Pin to top, Open in IDE (with `ide` set), Show changes, Actions and Close
session (click twice), and says the ticket, the branch, the folder and when the session started.

## Starting a session

With no session in the list, the page itself starts one: pick a repository, type the first message and press
**Start session**. **More options** opens the full form with what you typed. Next to it are the latest past
conversations, each with **Resume**.

**New session** asks for a repository or workspace, a ticket, a title and a first message, and can start the
session in a new git worktree — an existing branch is checked out as it is, a new one starts from the default
branch, and the worktree goes in a folder next to the repository ending in `-worktrees`, where it stays after the
session closes. **Model** starts it on Fable, Opus or Sonnet (`claude --model`) and **Effort** at low to max
(`claude --effort`); Default keeps Claude's own default. Both apply to that session only, and in a group to every
session in it, except that **Coordinator's model** can start the coordinator on another model.

![Starting a session from New session; its row appears and turns Working](media/start.gif)

With `presets` configured, **Start from** fills the form in for a kind of session; see
[configuration.md](configuration.md#presets). On a small screen the form takes the whole screen, and **Start
session** stays at its bottom edge.

Claude starts in auto mode, in its own tmux session. The repositories Claude ran in before are offered with no
setup at all; to list your own instead, see [repositories.md](repositories.md).

## Several repositories at once

For a task that changes several repositories, the **Multi** tab of New session starts one session per repository,
as a group. Tick the repositories (the box above the list filters it; the ticked ones stay as chips above it), and
give one ticket. Tick the worktree box to start each session in a new worktree of its repository, on one branch.

A ticked repository shows **− 1 +** on the right: press **+** to start more sessions in it, up to 9, for work that
splits inside one repository; **−** at 1 unticks it. While a repository has more than one session, the coordinator
is on and locked, since it splits the work between them, and the worktree box is off, since they share one folder.

Every session of the group is told, in its system prompt, which other sessions are in the group, where they run,
and how to message them. With **Let the sessions read each other's folders** each one can also read the others'
folders (`claude --add-dir`), so a session can check another repository's side of a contract without asking.

With **Add a coordinator**, one more session starts in the folder that holds the repositories, or in the one picked
in **Coordinator's folder**. Only it gets the first message: it splits the task, sends each session its part, answers their questions, collects their reports
and writes you one summary. Without a coordinator, every session gets the first message, and they tell each other
when a change affects another one.

A session messages another one by running `claude-inbox send <name> "<text>"`; the text reaches the other session
as a prompt starting with `[from <sender>]`, and a busy session gets it when its turn ends. Permission prompts of
every session still come to you, never to the coordinator.

Each session is told to report every turn in which it changed something, also one you started by typing to it
directly. The app does not rely on that alone: it messages the coordinator itself, as `[from claude-inbox]`, when a
session ends a turn without reporting it, stops on an error, ends, or goes silent. A session of a group that has
been working for 5 minutes without any sign of activity may have lost its connection, which Claude Code does not
report; it shows **No activity**, counts as needing you (its group header turns amber, and you get an alert), and
the coordinator is told. Any activity clears it.

## Sessions you start yourself

With the global hook installed ([install.md](install.md)), sessions started outside the app are listed too. Those
running in tmux — see `claude-tmux` — can be answered like any other; the rest are view-only.

## History

**History** at the foot of the list shows past conversations from Claude Code's own transcripts, searchable; one opens
as its Conversation, with a Resume button that starts it again in tmux, where it rejoins the list. The search box matches the title, the
first prompt, the title the page gave the session that held the conversation, the repository, ticket, branch and
folder.

## Alerts

A desktop notification fires when a session starts to need you, which includes stopping with an error and finishing
with questions; clicking it selects that session. **Alerts** in
**Settings**, at the foot of the list, turns them off. The browser asks for permission the first time.

**Sound** in Settings turns on a short two-note sound with each alert, for when you are away from the
screen. It is off by default and stays as you set it. After a reload, the browser allows sound only once you have
clicked or pressed a key on the page.

A screen reader hears how many sessions need you each time that number changes.

## Keyboard

**Settings**, **Keyboard shortcuts** shows the same list.

| Key | Does |
|---|---|
| <kbd>Ctrl</kbd>+<kbd>K</kbd> | Search |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> | Full screen terminal, and back |
| <kbd>↑</kbd> <kbd>↓</kbd>, <kbd>j</kbd> <kbd>k</kbd> | Move through the list |
| <kbd>1</kbd>–<kbd>9</kbd> then <kbd>Enter</kbd> | Pick an answer or a permission choice (the digit only moves to it, so a stray key never answers) |
| <kbd>Enter</kbd> | Jump to the reply box |
| <kbd>Shift</kbd>+<kbd>Enter</kbd> | New line in the reply box |
| <kbd>/</kbd> or <kbd>@</kbd> in a message | Pick a command or a file |
| <kbd>Esc</kbd> | Leave the reply box |
| <kbd>t</kbd> | Only this ticket, and back |
| <kbd>.</kbd> | The Actions menu |
| <kbd>Alt</kbd>+letter | The action with that `key` ([actions.md](actions.md#a-key-for-an-action)), also while typing |
| <kbd>Alt</kbd>+<kbd>I</kbd> | Attach the newest screenshot |
| <kbd>/</kbd> | Search |

## Linking to a session

`#session=<id>` in the URL selects that session once it is loaded — useful for another local page that links to
the session waiting on you.

`#session=<id>&only` shows that session alone, for a page that frames it: no list and no session
header, so the tabs, the conversation or terminal, and the message box fill the frame. The up and down keys do not leave the session.
A session that is not there gets a message that says so. A line on top shows only when the connection is down.

## Restarts

Stopping `serve` leaves the Claude sessions running in tmux. Start it again and it rebuilds their state from the
recorded events.
