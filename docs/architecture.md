# Architecture

How Session Inbox works inside. What it does for the user is in the [README](../README.md). Code comments cite the
sections of this file.

## Overview

One Go binary, `claude-inbox`, with three commands at its core:

- `claude-inbox serve` runs the local web app: it starts Claude sessions in tmux, follows their hook events,
  serves the page, and types answers into the sessions.
- `claude-inbox hook` is the hook command. It appends the hook payload to the session's event file and exits.
- `claude-inbox send` is run by a session of a group to message another one, through `serve`
  ([Session groups](#session-groups)).

The hook writes to files, so it works while the app is down. The app turns a session's events into its current
state with one pure function, tested against a recorded run (`testdata/spike-hooks.jsonl`).

```
 browser page ──HTTP/SSE/WS──▶ claude-inbox serve ──tmux new-session / send-keys──▶ tmux ── claude
      ▲                               │  ▲                                                   │
      │ SSE: session changed          │  │ polls every 200 ms                                │ hook events
      └───────────────────────────────┘  └──────── ~/.local/state/claude-inbox/events/<id>.jsonl ◀── claude-inbox hook
```

## State directory

`$XDG_STATE_HOME/claude-inbox/`, else `~/.local/state/claude-inbox/` (created by `serve`, mode 0700):

| Path | Written by | Content |
|---|---|---|
| `sessions/<id>.json` | serve, hook | Metadata: id, ticket, title, repo, dir, tmux name, created at; for discovered sessions also pid, tmux socket and pane. |
| `events/<id>.jsonl` | hook and serve | One JSON object per line: `{ts, source: "hook", payload}` or `{ts, source: "app", event}`. |
| `hook-settings.json` | serve, at start-up | The settings passed with `--settings`; points every hook at the absolute path of the binary. |
| `archive/` | serve | Metadata and events of ended sessions: History reads their titles by `claudeId`, the rest is for debugging; `serve` deletes files older than 30 days when it starts. A session archived twice (Close archives what the poll archived while Close waited for `SessionEnd`) gets its later events added to the archived file, never in its place. |
| `groups/<group id>.jsonl` | serve | The messages the sessions of a group sent each other: `{sentAt, from, to, text}` per line. |
| `serve.url` | serve | The login link of the running app; `claude-inbox send` reads it to reach the app. |

App events (`source: "app"`): `interrupt` (Esc sent), `denied` (No picked on a permission menu), `trust_prompt`
(the trust screen is showing), `pane_gone` (tmux session vanished), `process_gone` (the `claude` process of a
discovered session is gone), `closed`, `screen_prompt` (a menu no hook reported is on the screen; the payload is
that menu as a question), `screen_prompt_gone` (that menu left the screen unanswered), `answered` (an answer
from the app took a menu off the screen before any hook said so), `stalled` (a working session of a group has
fired nothing for 5 minutes), `permission_choices` (the entries of the permission menu on the screen, and the
warning above its question) and `reviewed` (the user marked a finished turn as done). `trust_prompt` carries the
warning on the trust screen, if it has one. The last five carry a `seq`, so an event that
arrives after the session has moved on changes nothing. Interrupt and Deny fire no hook, the trust screen comes
before any hook, and Claude Code asks some things without a hook at all, so the app records them itself. Keeping
them in the same file keeps one ordered history per session, so a restart replays exactly what happened.

## Hook modes

Two hook modes:

- **App sessions**: `claude-inbox hook --state-dir <dir>`, passed with `claude --settings hook-settings.json`. The
  app picks a random 8-character id, passes it as `INBOX_SESSION` (`tmux new-session -e`), and the hook records into
  that id's file. Without `INBOX_SESSION` it does nothing.
- **Discovered sessions**: `claude-inbox hook --discover`, in the global `~/.claude/settings.json`, so it runs for
  every Claude session on the machine. With `INBOX_SESSION` set it does nothing (the app-mode hook of the same
  session already records it). Otherwise the id is the payload's `session_id`, which must be a lowercase UUID
  because it becomes a file name; anything else is dropped with a line on stderr. If `sessions/<id>.json` does not
  exist yet, the hook writes it first (temporary file + `link`, so two hooks racing on the first event leave one
  whole file), then appends the payload.

`claude-inbox setup` adds the global hook. It edits `settings.json` in place: keys keep their order, values it
does not touch keep their exact bytes, and the file keeps its indent. A hook counts as the app's when its command
runs a binary named `claude-inbox` with `hook --discover`, however the path is written or quoted, so a second run
adds nothing. It shows the diff, asks, backs the file up (never overwriting a backup), follows a symlinked file,
writes through a temporary file and a rename, and refuses when the file changed while it was asking. `--remove`
takes out every such hook, then entries and events left empty.

Both register the same ten events (`hook.Events`), matcher `*`, timeout 5 s: `SessionStart`, `SessionEnd`, `UserPromptSubmit`,
`PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `PermissionRequest`, `PermissionDenied`, `Stop`, `StopFailure`.
`--settings` hooks run alongside the global ones, so an app session runs both.

The hook never gets in a session's way: it finishes in a few milliseconds (1.7 ms on average, 14 ms with a 1 MiB
payload), prints nothing to stdout, and always exits 0, even when it cannot write.

The binary lives at a fixed path (`~/.local/bin/claude-inbox`, `make install`), because running sessions keep the
hook path they were started with.

## Packages

| Package | Responsibility |
|---|---|
| `cmd/claude-inbox` | The config file, flag parsing, and the `serve`, `hook`, `setup`, `send` and `tmux-name` commands. |
| `internal/settings` | Adds the global hook to Claude Code's `settings.json` and takes it out, editing the JSON in place. |
| `internal/hook` | Read stdin, wrap it in `{ts, source, payload}`, append it to the event file under `flock`. |
| `internal/store` | State directory layout, session metadata, appending app events, reading event files from a saved offset, archiving. |
| `internal/state` | `Apply(Session, Event) Session`, the pure state machine, plus the view model sent to the page. |
| `internal/session` | The manager: start, close, answers with delivery confirmation, event polling, pane, process, branch and trust checks, replay. |
| `internal/tmux` | Thin wrapper over the `tmux` CLI. Targets are exact: `=name`, or a pane id `%<n>`. |
| `internal/answer` | Turns an answer into a key sequence; reads menus and their numbers from a captured screen. Everything that depends on how Claude Code words and draws that screen is in `wording.go`, so a release that changes the output has one file to re-read. |
| `internal/proc` | Finds the `claude` process of a discovered session and tells whether it still runs: `/proc` on Linux, `ps` on macOS. |
| `internal/transcript` | Reads Claude Code's transcripts (`~/.claude/projects/<folder>/<id>.jsonl`) for History, Preview and the live Conversation tab. |
| `internal/complete` | What a message can name: the slash commands of every source, and finding files by a few letters. |
| `internal/gitdiff` | Default-branch detection, merge base, `--numstat`, patch, untracked files, worktrees; the Changes tab's commit, push and pull request. |
| `internal/action` | The configured actions: validation, the `{input}` placeholder, and running a `run` action's command (own process group, timeout, output tail). |
| `internal/server` | Routes, auth middleware, the SSE hub, session handlers, the terminal WebSocket. |
| `web/` | `index.html`, its stylesheets in `css/` (one per cascade layer), its scripts in `js/` (one per feature, loaded in order) and vendored xterm.js, embedded with `go:embed`. |

Third-party modules: `github.com/creack/pty` (a PTY for `tmux attach`), `github.com/coder/websocket` (terminal
socket), `github.com/stretchr/testify` (tests). Everything else is the standard library.

## State machine

Session state: `kind` (Trust, Idle, Working, Question, Permission, Done, Ended, Unknown), `since`, `seq`
(incremented on every change), plus the content of the current kind.

A session is *blocked* while a menu is on its screen (Trust, Question, Permission) or it is stalled: it cannot go
on, the screen reader leaves it alone, and a coordinator gets no notices. It *needs you* (`needsYou`) when it is
blocked, or when its turn ended on an error or with `points` and was not marked as done. For a worker of a group
only the error counts: its questions are its coordinator's.

| Event | New state |
|---|---|
| any hook event with a non-empty `agent_id` | unchanged |
| `SessionStart` | Idle |
| `UserPromptSubmit` while Working | unchanged: the prompt is queued, and the tool that runs goes on |
| `UserPromptSubmit` otherwise | Working |
| `PostToolUse`, `PostToolUseFailure`, `PermissionDenied` | Working; `last` = the call, `{tool, detail, description}`, which the row shows between two steps |
| `PreToolUse` | Working; activity = tool name plus its `description` or `command`; `command` = the command of a Bash call; `description` = its `description` |
| `PermissionRequest`, `tool_name` = `AskUserQuestion` | Question; questions with options and `multiSelect` |
| `PermissionRequest`, any other tool | Permission; tool, command, description |
| `PermissionRequest` whose `tool_input` does not parse | Unknown |
| `Stop` | Done; text = `last_assistant_message`, and `points`: the numbered questions of its last numbered list that has two or more, `[{n, text}]`, which the page answers one by one |
| `StopFailure` | Done, marked as an error |
| `SessionEnd` with `reason` `clear` or `resume` | unchanged: the next conversation starts in the same process |
| `SessionEnd`, app `pane_gone`, `process_gone`, `closed` | Ended |
| app `trust_prompt` | Trust, with its `warning` |
| app `permission_choices` for the current `seq`, while Permission | Permission, with `choices` and `warning`; `seq` stays, so an answer picked meanwhile is not stale |
| app `reviewed` for the current `seq`, while Done | Done, marked `reviewed` |
| app `interrupt`, app `denied` | Idle |
| app `screen_prompt` | Question read from the screen, marked `fromScreen`; ignored when a hook already said what the session waits on |
| app `screen_prompt_gone` for the current `seq` | back to the state the session was in before the menu appeared |
| app `stalled` for the current `seq`, while Working | Working, marked `stalled`, which counts as "needs you"; the next event of any kind clears it |
| app `answered` for the current `seq` | Working after a question or a permission, Idle after the trust screen, else back as for `screen_prompt_gone` |
| any other event | unchanged |

## Answers to keys

| Answer | Keys |
|---|---|
| Question, option *i* (0-based) | `i+1` |
| Question, free text | `len(options)+1`, then the text as literal, then `Enter` |
| Question with several sub-questions or `multiSelect` | refused; the page says "Answer in the terminal" |
| Permission, choice *i* (0-based) | `i+1`, if the menu on the screen still has the choices the page showed, else refused; a `No` entry is followed by an app `denied` event |
| Permission, Allow (no choices read yet) | `1` |
| Permission, Deny (no choices read yet) | the number of the `No` entry, read from `capture-pane`, then an app `denied` event |
| Permission, free text | Deny, then the text as a normal message (after Deny, Claude waits for "what to do instead") |
| Message (Working, Done, Idle) | the text as literal, then `Enter`; while Working, Claude queues it |
| Interrupt | `Escape`, then an app `interrupt` event |
| Trust the folder / don't | `Down`, `Enter` / `Enter` (Claude exits) |

Option numbers shift with the number of options and the permission mode, so keys are computed from the payload or
read from the screen, never hardcoded. Text with line breaks is refused: a newline would submit early.

Every answer request carries the state's `seq`. The server refuses it with 409 if the session has moved on, so an
answer never lands in a different prompt than the one on screen.

A sent message counts as delivered only when its `UserPromptSubmit` arrives. If none arrives within 3 s, the
server sends `Enter` once more; if there is still none after another 3 s, the page shows "Not sent. Check the
terminal."

Many slash commands start no turn and fire no hook (`/clear`, `/model`). A message that starts with `/` therefore also
counts as delivered when, after those 3 s, the input box on the screen no longer holds it. Only a command still in the
box gets the second `Enter`: on a screen the command opened, it would pick an entry.

A message that ends in a file mention (`@path`) is typed with a space after it. Without one, Claude Code's own file list
is still open and takes the `Enter`.

## HTTP API

All under `127.0.0.1:<port>` (default 7788). One session is `/api/session/{id}`, the list is `/api/sessions`.
Errors are `{message, code}`.

| Route | Purpose |
|---|---|
| `GET /?token=…` | Sets the auth cookie (HttpOnly, SameSite=Strict) and redirects to `/`. |
| `GET /` | The page. |
| `GET /api/sessions` | All sessions with their state. |
| `POST /api/sessions` | Start a session: `{dir, ticket, title, prompt, worktree, branch}`. |
| `POST /api/groups` | Start a group: `{dirs, counts, ticket, tickets, title, prompt, workerPrompt, worktree, branch, coordinator, coordinatorModel, coordinatorDir, shareDirs}`; answers the started sessions. |
| `GET /api/group/{id}/messages` | The messages the group's sessions sent each other, oldest first. |
| `GET /api/session/{id}` | One session. |
| `PATCH /api/session/{id}` | Rename: `{title}`; an empty title shows the folder name again. |
| `PUT` / `DELETE /api/session/{id}/pin` | Pin / unpin; kept in the session's meta, answers the session. |
| `DELETE /api/session/{id}` | App session: close (`C-c`, `/exit`, `Enter`, wait up to 5 s for `SessionEnd`, kill the tmux session, archive). Discovered session: hide (archive, no keys sent). |
| `POST /api/session/{id}/answer` | `{seq, option}` or `{seq, text}` or `{seq, allow}`. |
| `POST /api/session/{id}/message` | `{text}`. |
| `POST /api/session/{id}/send` | `{to, text}`: session `{id}` messages the session of its group named `to` (tmux name or id); see [Session groups](#session-groups). |
| `POST /api/session/{id}/interrupt` | Sends Esc. |
| `POST /api/session/{id}/review` | `{seq}`: marks a finished turn as done, so it stops needing the user. Sends no keys; 409 when the session moved on. |
| `POST /api/session/{id}/action` | `{list, index, input}`: the action at `index` of `primary` or `secondary`. A `send` action goes through the message path (`{input}` replaced) and answers `{session}`. A `run` action runs `sh -c <command>` in the session's folder with `$INBOX_INPUT`, in its own process group, killed after 5 minutes, and answers `{run: {exitCode, output, truncated, timedOut}}` with the last 16 KiB of output; 409 while the session is working or its folder is unknown. An unknown action or a missing input is a 400. |
| `GET /api/session/{id}/diff` | Files with +/−, patch, untracked files, and `uncommitted`: the paths a commit would take. |
| `POST /api/session/{id}/commit` | `{message, paths}`: `git add --all -- <paths>`, `git commit -m <message> -- <paths>`, paths literal; answers `{output}`. 409 while the session is working. |
| `POST /api/session/{id}/push` | `git push --set-upstream origin HEAD`; answers `{output}`. 409 on the default branch or a detached HEAD. |
| `POST /api/session/{id}/pr` | Pushes, then `gh pr view <branch>`, else `gh pr create --draft --fill --head <branch>`; answers `{url}`. 404 without `gh` on PATH. |
| `POST /api/session/{id}/open-ide` | Runs the `--ide` command on the session's folder (detached); 404 without one. |
| `GET /api/session/{id}/pulls` | The pull requests whose text names the session's ticket, `[{ref, title, state, updatedAt}]` with `ref` as `owner/repo#number`, latest first; `[]` without a ticket. 404 without `gh` on PATH, 409 when `gh` fails. |
| `GET /api/screenshots/latest` | The newest image (png, jpg, jpeg, webp) of the `screenshots` folder: `{name, path, takenAt}`. 404 without a folder or an image. |
| `GET /api/screenshots/{name}` | That image, for the thumbnail: only a plain image name, a regular file of the folder. |
| `GET /api/session/{id}/terminal` | WebSocket: the live terminal. |
| `GET /api/conversations` | History: past conversations from the transcripts that no listed session holds, latest first. |
| `GET /api/conversation/{id}/messages` | What was said and done in a conversation, live or past: `{version, entries, cut}`, the last 300 entries of the transcript's last 2 MB, oldest first. An entry is `user`, `claude`, `error` or `note` with `text`, or `tool` with `id`, `name`, `detail`, `output`, `done`, `failed`. With `?have=<version>`, 204 when nothing was written since; the page asks every 2 s while the Conversation tab is open. |
| `GET /api/conversation/{id}/preview` | The first prompt, the last three prompts and Claude's last reply. |
| `POST /api/conversation/{id}/resume` | `claude --resume <id>` in its folder as a new app session, with no prompt. `{id}` is the conversation's Claude id, or the id of the app session that last held it, listed or archived (404 when neither is known). An optional body `{model, effort, title}` starts it with `--model` and `--effort` (the values `POST /api/sessions` takes) and names it. 409 while it runs in a listed session or when its folder is gone. |
| `GET /api/commands` | The slash commands a message can start with, `[{name, description, hint, source, screen}]`, for `?session=<id>` or, before a session starts, `?dir=<folder>`, which must be one `GET /api/repos` lists. See [Suggestions](#suggestions). |
| `GET /api/files` | The files and folders (these end in `/`) that `?q=` finds in the same place, best first, at most 50. |
| `GET /api/repos` | The folders a session can start in, in the start form's order, each with the `group` heading it is listed under: the repositories Claude ran in before (latest first), the workspaces, then the other repositories under the roots; or, with `repo_groups` configured, the groups' repositories and workspaces in config order, then the workspaces no group lists. |
| `GET /api/config` | `{ide, pr, stripPrefix, embedOrigin, primaryActions, secondaryActions, presets, screenshots}`: which optional buttons the page shows (`pr`: `gh` is on PATH; `screenshots`: a folder is set), the prefix it leaves out of repository names, the origin that may frame it, the actions as `{label, kind, text, input, confirm, key, suggest}` (`kind` is `send` or `run`, `text` the prompt or command), and the start form's presets as configured. |
| `GET /api/stream` | SSE: one message per state change, flagged `live`. |

Auth: `serve` makes a random 32-byte token per run and prints the login URL. Every `/api/` request needs the cookie
(constant-time compare). Every request needs a `Host` of `127.0.0.1:<port>` or `localhost:<port>` (blocks DNS
rebinding). Every request other than `GET` and `HEAD`, and the WebSocket, also needs a matching `Origin`. Every
response carries `Content-Security-Policy: frame-ancestors 'self'`, plus `embed_origin` when set, so no other page
can frame the app (clickjacking).

## Starting a session

1. The folder must be one that `GET /api/repos` lists, so a request cannot start Claude in an arbitrary folder.
   The ticket is free text; if empty, it is the first match of the ticket pattern in `git branch --show-current`.
2. With `worktree`, the app first checks `branch` out into a new git worktree next to the repository.
3. Pick the tmux name `<ticket>-<repo>` (`no-ticket-<repo>` without one), with the strip prefix left out of the
   repository name; add `-2`, `-3`… if it exists.
4. Write the metadata, then run
   `tmux new-session -d -s <name> -c <dir> -e INBOX_SESSION=<id> -x 200 -y 50 -- claude --settings <hook-settings.json> --permission-mode auto <prompt>`.
5. Set `status off` and `mouse on` on that tmux session: no tmux bar in the page, and the mouse wheel scrolls.
6. If no `SessionStart` arrives within 3 s, capture the pane; if it shows the trust question, append
   `trust_prompt` with the warning about permissions the folder's settings give. The page then asks "Trust this
   folder?".

## Session groups

`POST /api/groups` starts one session per repository in `dirs`, on one ticket, as a group with a new 8-character
group id, which every member keeps in its metadata (`group`) next to its part (`role`: `coordinator` or
`worker`). With `tickets`, it starts one session per ticket in every folder instead, each on its own ticket and
named after it (`<ticket>-<repo>`), so several sessions can work in one folder; `ticket` is then the coordinator's.
`counts` (folder → number, 1 to 9, as in `dirs`) starts that many sessions on `ticket` in a folder, named
`<ticket>-<repo>`, `<ticket>-<repo>-2`, …. Several tickets or a count above 1 take no worktree, since the sessions
in a folder would all share one branch.

1. Each folder must be listed, as for a single session. With `worktree`, every worktree is made first, so a bad
   branch starts nothing.
2. With `coordinator`, one more session runs in the deepest folder that holds all the repositories, named
   `<ticket>-coordinator`; with `tickets` or several sessions in one folder, it runs in that folder, next to the workers.
   `coordinatorDir`, one of the listed repositories, puts it there instead.
3. Every tmux name is reserved before any session starts, so each session's system prompt can name all of them.
4. Each session runs `claude … [--add-dir <the other members' folders>] --append-system-prompt <the group> [<prompt>]`.
   The system prompt lists the members (name, role, repository, folder), says how to message one, and gives the
   session its part. `--add-dir` takes several values, so the system prompt sits between it and the prompt. With
   a coordinator only the coordinator gets the prompt; without one every session does. With `workerPrompt`, every
   worker gets it instead, `{ticket}` replaced by its ticket, and the system prompts say the workers have their part.
5. A session that fails to start leaves the others running; the request answers with the error.

`claude-inbox send <name> <text>` reads the sender's id from `INBOX_SESSION` and the app's link and token from
`serve.url`, and posts to `POST /api/session/{id}/send` with the token cookie and the app's `Origin`. The manager
finds the target by tmux name or id among the sender's group, sends `[from <sender>] <text>` as a normal message
(queued while the target works), and appends the message to `groups/<group id>.jsonl` for the Group tab.

The app also tells a coordinator what its workers cannot or did not, as messages from `claude-inbox`. Watching the
live events of each worker (never replayed ones), it makes a notice when a worker:

- ends a turn without having run `send` since the turn's `UserPromptSubmit`: one started by the user typing to it
  directly (the notice quotes the prompt and the last reply), or one started by a group message it did not answer;
- stops on `StopFailure`;
- ends (`SessionEnd`, `pane_gone`, `closed`);
- stalls: no event of any kind for 5 minutes while Working. A lost connection fires no hook, so silence is the only
  sign of it. The app records `stalled`, which also puts the session in front of the user.

Each poll sends a coordinator its waiting notices as one message, unless it has a send on its way or waits on the
user; then they wait for a later poll. Two messages in a row to an idle session would start with two `C-c`s, which
Claude Code reads as exit. Notices for a group without a running coordinator are dropped.

## Following events

One goroutine owned by `serve` polls the event files every 200 ms from their saved offsets, runs new lines through
`state.Apply`, and publishes every change to the SSE hub. Every second it also lists `sessions/`, so a discovered
session appears within a second of its first event; that listing is separate from the 200 ms poll because reading
the events of sessions already on the list is what has to be prompt. Every 5 s the app checks that each app
session's tmux pane still exists (`pane_gone` otherwise) and that each discovered session's `claude` process still
runs (`process_gone`). A session that reaches Ended is archived and leaves the list; its conversation is then in
History.

Hooks do not cover everything Claude Code asks: a new MCP server, a usage limit, and other prompts reach the
screen with no hook behind them. So the app reads the screen (`capture-pane`) of each session that runs in tmux,
waits on nothing a hook reported, has no answer on its way, and has been quiet for 2 s. A numbered menu there
becomes a `screen_prompt`, which the page shows as a question marked "read from the screen"; when the menu leaves the
screen unanswered, a `screen_prompt_gone` puts the session back where it was. A session whose screen keeps
showing the same menu is not recorded again.

A permission's hook names the tool but not the menu's entries, so the app reads those too: at every poll for the
first 3 s, as the menu is drawn a moment after the hook, then at the growing interval below, in case another menu
takes its place. Each menu that differs from the last becomes a `permission_choices`.

The wait between those reads starts at 2 s and doubles, up to 30 s, for every read that finds nothing — a session
left finished overnight costs a handful of reads instead of one every two seconds. Anything worth watching puts it
straight back to 2 s: a menu on the screen, a question the session is already showing (whose leaving has to be
noticed quickly), or any event at all. The cost is that a menu appearing on a long-quiet session is seen up to
30 s late.

On start-up `serve` replays every file and publishes nothing until the replay is done, so no stale alerts fire
(only `live` changes alert).

## Discovered sessions

The hook walks up from its parent (at most 5 levels) to the first process whose `/proc/<pid>/comm` is `claude`,
and records its pid and start time (field 22 of `/proc/<pid>/stat`). A pid with a different start time counts as
gone, so a reused pid is not mistaken for the session. Not found → pid 0, and the session leaves only on
`SessionEnd` or Hide.

macOS has no `/proc`: there the hook runs `ps -A -o pid=,ppid=,lstart=,args=` once (in the C locale) and walks the
same way, taking a process as `claude` when its first argument is `claude` or a path ending in it; the start time
is `lstart` in Unix seconds. The liveness check asks `ps -p <pid>`. The parsing is plain code (`ps.go`), tested on
every system; only the `ps` call is macOS-only.

`TMUX` gives the socket path (its first comma-separated field) and `TMUX_PANE` the pane. A discovered session in
tmux is answered, messaged, interrupted and shown in the Terminal tab exactly like an app session, through its
pane on its socket (`tmux -S`). Outside tmux it is view-only: those requests return 409 "Answer it where it runs."

`scripts/claude-tmux` starts claude inside a new tmux session, so a session started in an IDE terminal can be
answered too. `claude-inbox tmux-name` gives it the name, from the same config as `serve`: `<ticket>-<repo>`, or
just `<repo>` without a ticket. It passes `TERMINAL_EMULATOR`, `CLAUDE_CODE_SSE_PORT` and
`ENABLE_IDE_INTEGRATION` on, so `/ide` keeps working, and prints the resume command when claude exits.

## Terminal

The WebSocket handler starts `tmux attach-session -t <target>` in a PTY (`TERM=xterm-256color`), copies bytes both
ways, and resizes the PTY on `{"type":"resize","cols":…,"rows":…}` messages. The PTY must be the attach process's
controlling terminal (`pty.Start` does this); otherwise tmux never sees the resize. The page sends its size in the
socket URL too, because a resize sent while the tmux client starts can be lost. Closing the socket kills the attach
process, which only detaches; the session keeps running.

The tmux window takes the size of the client used last, so a small Terminal tab shrinks the session's own screen. The
tab therefore keeps at least half of the session's height and the request under it scrolls: a menu cut off by
Claude Code ("↑ 17 more lines") cannot be read, and the app then refuses to answer it.

## Diff

Base: `git symbolic-ref --short refs/remotes/origin/HEAD`, else the first of `origin/master`, `master`,
`origin/main`, `main` that exists. Then `git merge-base HEAD <base>`, `git diff --numstat <mb>` and `git diff <mb>`
(working tree, so uncommitted changes count), plus `git ls-files --others --exclude-standard` for new files.
The patch is capped at 1 MiB and untracked files at 500. A workspace has no single repository, so its Changes tab
says so.

`git status --porcelain -z --no-renames --untracked-files=all` lists the uncommitted paths; Commit takes the list
the page last loaded, so a file that changes after that stays out. Commit, push and `gh` run with a 2-minute
timeout, `GIT_TERMINAL_PROMPT=0` and `GH_PROMPT_DISABLED=1`; a failure is a 409 with what the command printed.

## Page

Plain HTML, CSS and JavaScript, no build step. xterm.js and the fonts are vendored in `web/vendor/` (versions and
checksums in `VERSIONS`) and embedded, so the page loads nothing from the internet. The Terminal tab is an xterm.js instance on the WebSocket. Alerts use
the browser Notification API: on a `live` change into Question or Permission, the page shows a notification (tag =
session id), and clicking it focuses the window and selects that session. The Alerts toggle is kept in
`localStorage`. A `#session=<id>` link selects that session; with `&only` after the id the page shows that session alone (the `solo` class on `<html>`, `responsive.css`).

The Conversation tab (`conversation.js`) draws `GET /api/conversation/{id}/messages`. Claude's text goes through
`markdown.js`, which escapes it first and then adds its own tags, so a reply cannot put markup on the page. A redraw
replaces only the entries that differ, and the view stays at the end only when it was there. Each paragraph, list item and table row of a live session's replies carries a quote button (`quoteButton` in `markdown.js`, `data-act="quote"`); `quoteLine` in `reply.js` appends the line to the message box as `> line`. A tool call without a
result is left out while the session is live: the line at the end, or the request under the conversation, says it.

Full screen (`fullscreen.js`) is the `full` class on `<html>`: the detail pane with the Terminal tab, fixed over the
page. The way into the monitor is the browser's Fullscreen API. Quick search (`quick.js`) builds its list from what the
page holds each time it is typed in; it asks the server only for the repositories, once.

### Suggestions

`suggest.js` shows the list for a `/` at the start of a message and for an `@` word. It is one popover, placed on the
box being typed in and moved into the dialog for the New session form. Commands are fetched once a minute per place and
filtered in the page; files are asked for as you type.

`internal/complete` collects the commands, and the first source of a name wins: `.claude/skills` and `.claude/commands`
from the session's folder up to the repository's root, then `~/.claude`, then the plugins that
`plugins/installed_plugins.json` lists and the settings enable, then the skills Claude Code listed to Claude in the
transcript (`skill_listing`), then the built-in commands. Nothing on disk lists those, so `builtin.go` does. Its `screen`
flag marks the ones whose answer shows only in the terminal. Files come from `git ls-files`, or from a bounded walk where
the folder is no repository.

### Actions and frames

Actions: the primary chips render inside the composer, along the bottom of the reply box and beside its Send
button: the five sent most often, pinned ones first (`shownChips`, counted per label in `localStorage`), the rest behind a "+N more"
chip; `fitBar` still keeps them to two rows, measured from the bar's own top, on a narrow pane. A state with nothing to type into shows the same row on its own (`.composer.bare`). The menu (`#act-menu`, fixed, outside the
detail so redraws leave it alone) draws its search box once and redraws only its rows, at most 200, so typing keeps
the caret. An action greys out with the reason when the session cannot take it (a `send` while a question waits, a
`run` while Claude works); the server checks again. A `confirm` action arms on the first click, like Close.

Framed by `embed_origin`, the page adds the `framed` class (transparent background, and
surfaces drawn as shades of the text colour, so the parent's background runs through), posts `home:theme?` to the
parent and applies the `home:theme` answers, which it accepts from that origin only. Its own requests still go to
its own origin, so the embed origin is not added to the allowed `Origin`s.

Whenever the session shown in the detail pane changes, a framed page posts `{type: 'inbox:session', id, title}` to the parent
(`null`s when none is open; the title is the one the list shows). Home puts it into its window title, and the page's own
`document.title` reads `<title> · Session Inbox`: the activity recorder logs the window title with every click and typed
message, so it can tell which session they went to.

## Edge cases

| Case | Handling |
|---|---|
| Events from internal agents | Ignored when `agent_id` is set. |
| Interrupt and Deny fire no hook | The app appends `interrupt` or `denied` after sending the keys. |
| Folder not trusted yet | Trust screen detected after start → Trust state; the page offers Trust / Don't trust. |
| An Enter does not submit | Delivery is confirmed by `UserPromptSubmit`, for a slash command also by the input box; one retry, then "Not sent. Check the terminal." |
| Answered in the terminal instead of the app | `PostToolUse` moves the state on; a later app answer gets 409 because `seq` changed. |
| tmux pane disappears without `SessionEnd` | The 5 s check appends `pane_gone` → Ended. |
| Claude Code changes a payload | An unparsable `PermissionRequest` gives Unknown; the page shows "Unknown state" and the Terminal tab. Unknown event names are ignored. |
| App down while states changed | Replay at start-up; only changes seen afterwards are `live` and alert. |
| Hook cannot write (disk full, permissions) | Exits 0 anyway, so Claude is not affected; the session's state goes stale, and the Terminal tab still works. |
| `tmux`, `claude` or `git` missing | `serve` exits at start with a message naming the missing one. |
| Token missing or wrong | 401, and the page says to open the link `serve` printed. |
| A session already running when the global hook was installed | Appears on its next hook event. |

## Testing

- **Unit** (`make test`, `make lint`, in Docker): none of them needs tmux or `claude`; the diff tests use the
  image's `git`.
- **Integration** (`make test-integration`, on the host, `//go:build integration`): the tmux wrapper and the
  terminal socket against a real tmux on a private socket.
- **End-to-end** (`make test-e2e`, on the host, opt-in): a real `claude` through the HTTP API: question, free text,
  permission, done, interrupt, close, restart, and a discovered session. Costs tokens and takes minutes.
- **Fixtures**: a recorded hook run for events, captured screens for menu numbers. When a Claude Code update
  changes either, re-capture them and the tests show what moved.

Build, unit tests and lint run in Docker with pinned images; integration tests and the app itself run on the host,
because they drive the host's tmux, `claude` and repositories.
