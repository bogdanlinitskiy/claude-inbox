# Your own actions

Actions are your own buttons for the selected session. One types a prompt or a slash command into it, the other
runs a shell command in its folder and shows you the output.

![The Status action runs git status in the session's folder](media/actions.gif)

They live in `~/.config/claude-inbox/config.json`, in two lists:

- `primary_actions` become the row of actions along the bottom of the reply box: the five you send most often
  (counted in this browser; the order of the list breaks a tie; a pinned one is always among them), and the rest behind a "+N more" chip that opens
  them all in a searchable list. Their <kbd>Alt</kbd> keys work for the ones behind it too. Each one leads with where it acts: `>` types at
  Claude's prompt, `$` runs a shell command in the session's folder.
- `secondary_actions` fill **Actions** of the session menu (or press <kbd>.</kbd>), which opens with its
  search box focused.

Both take the same entries, an action may be in both, and neither has a size limit.

```json
"primary_actions": [
  {"label": "Commit", "send": "Commit the changes made during this session"},
  {"label": "Ultracave", "send": "/ultracave"},
  {"label": "Ticket…", "send": "Work on {input}", "input": "Ticket id"}
],
"secondary_actions": [
  {"label": "Pull", "run": "git pull --ff-only", "confirm": true},
  {"label": "Switch branch", "run": "git switch \"$INBOX_INPUT\"", "input": "Branch"}
]
```

## Entries

Each entry has a `label` and exactly one of `send` or `run`:

**`send`** — text typed into the session as a prompt, exactly as the reply box does it, so a slash command works
too. Available while the session is idle, finished or working (a working session reads it after the current step),
not while it waits on a question.

**`run`** — an `sh` command run in the session's folder, not seen by Claude. Its output and exit code show in a
notice. Refused while the session is working, so it cannot race Claude's edits, and stopped after 5 minutes.

## Asking for one line

`input` asks for one line before acting, with the given text as its label:

- a `send` puts the answer where `{input}` is;
- a `run` gets it in `$INBOX_INPUT`, never pasted into the command.

`confirm: true` asks for a second click first.

`suggest: "pull_requests"` lists, under the field, the pull requests whose text names the session's ticket
(`gh search prs`, kept to the owner of the session's GitHub repository when it has one); a click puts one in the
field as `owner/repo#number`. It needs `gh` on PATH and an `input`.

```json
{"label": "Merged", "send": "{input} is merged: follow its CI and deploy", "input": "Pull request", "suggest": "pull_requests"}
```

## A key for an action

`key`, one lowercase letter, acts with <kbd>Alt</kbd>+that letter from anywhere on the page, the reply box and
the terminal included; the button shows it. An action with an input opens its field instead. Two actions cannot
share a key (one action in both lists can keep its key in both), and <kbd>Alt</kbd>+<kbd>I</kbd> is taken by the
screenshot button. Your browser may have its own uses for some <kbd>Alt</kbd> keys (Chrome on Linux opens its
menu with <kbd>Alt</kbd>+<kbd>E</kbd> and <kbd>Alt</kbd>+<kbd>F</kbd>), so leave those free.

```json
{"label": "Next?", "send": "What is the next step?", "key": "n"}
```

## Pinning an action to the bar

`"pin": true` on a primary action keeps it on the bar whatever its use count: pinned actions take the bar's slots
first, in list order (more pins than slots, the later ones go behind "+N more"), and the others fill what is left
by use. The bar still shows them in list order.

```json
{"label": "What?", "send": "Say it again in plain words.", "key": "w", "pin": true}
```

A malformed entry stops `serve` with the name of the entry.

## A note on run

A `run` action executes whatever you put in it, with your own permissions. The page can only pick an action by its
place in the list — it can never send a command of its own — but anyone who can open the app can trigger every
`run` you configured. See [security.md](security.md).
