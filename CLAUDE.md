# claude-inbox (Session Inbox)

A local web app that lists every running Claude Code session, with the ones waiting on a question or permission on
top. It answers them by typing into their tmux pane, shows their live terminal and diff, and alerts when one starts
waiting.

One Go module at the repository root: `cmd/claude-inbox` is the binary, `internal/` its packages, `web/` the
page it embeds.

## How it works

One binary, `claude-inbox`, installed at `~/.local/bin/claude-inbox`:

- `serve` — the web app (http://127.0.0.1:7788/); starts sessions in tmux and saves its login link to
  `~/.local/state/claude-inbox/serve.url`.
- `hook --state-dir <dir>` — the `--settings` hook of sessions the app starts (keyed by `INBOX_SESSION`).
- `hook --discover` — the global hook in `~/.claude/settings.json`, for sessions started elsewhere; `setup` adds it
  there (`setup --remove` takes it out).

Hooks append events to `~/.local/state/claude-inbox/events/<id>.jsonl`; `serve` polls them and
`internal/state.Apply` turns them into each session's state. `scripts/claude-tmux` starts claude inside tmux from
an IDE terminal, so the app can answer it.

## Docs

- `README.md` — what, why, how, quick start; it links everything else and stays short.
- `docs/install.md`, `docs/guide.md`, `docs/configuration.md`, `docs/repositories.md`, `docs/actions.md`,
  `docs/security.md`, `docs/development.md` — the details the README links to. New user-facing behaviour goes in
  the fitting one, not in the README.
- `docs/architecture.md` — design: state directory, hook modes, packages, state machine, HTTP API. Code comments
  cite its sections.
- `docs/media/README.md` — the demo GIFs and where each is shown.

## Commands

```bash
make build             # in Docker
make test              # in Docker
make lint              # in Docker
make test-integration  # on the host, drives a real tmux on a private socket
make install           # build and install to ~/.local/bin; running sessions and the global hook use this path
```

Never `make run` (opens a browser) or `make test-e2e` (a real claude, costs tokens, takes minutes) unless asked.

A change to the binary or `web/` is finished only after a reload: run it without being asked, so the user sees the
change in the browser. The reply's last line says `inbox reloaded`, or why it was not. The inbox runs in home's tmux session `home-inbox`:

```bash
make install && tmux respawn-pane -k -t '=home-inbox:'
```

**Check the page.** A change to `web/` is finished only after the reload and a headless check, before the reply
calls it done. The page needs the login link, which holds the token: pass it straight from the file and never print
it.

```bash
google-chrome --headless=new --disable-gpu --window-size=1500,1000 --virtual-time-budget=10000 \
  --enable-logging=stderr --v=0 --screenshot=<scratchpad>/check.png "$(cat ~/.local/state/claude-inbox/serve.url)" \
  2>&1 | grep CONSOLE
```

It prints no error, and the screenshot is read. A state the live sessions don't show is rendered from sample data
in a scratchpad page that loads the app's CSS and script. The reply says what the check showed.

**Demos** (a design to look at before it is built) go in `demos/`, which git ignores; the reply ends with the link
that opens one, and it is deleted once its design is applied.
