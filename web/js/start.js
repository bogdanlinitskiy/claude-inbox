'use strict';

// The start screen: with no session open and none to open, the space starts one or picks up a past conversation.
// The full form (ticket, worktree, model, several repositories) stays in the New session dialog.

const MAX_START_REPOS = 6;
const MAX_START_PAST = 5;

// renderStart draws the screen once; later renders refresh only the conversations, so the typed text stays.
function renderStart() {
  if (!$('#start-form')) {
    $('#pane').innerHTML = `<div class="begin">
      <form id="start-form" autocomplete="off">
        <h2>Start a session</h2>
        <fieldset class="repos" id="start-repos"><legend class="sr">Repository</legend><p class="hint">Loading…</p></fieldset>
        <div class="composer">
          <div id="start-shot"></div>
          <label class="sr" for="start-prompt">First message</label>
          <textarea id="start-prompt" rows="3" placeholder="What should Claude do? e.g. Fix the flaky login test"></textarea>
          <div class="composer-foot"><button type="button" class="btn" data-start="more">More options</button>
            <div class="composer-send"><button type="button" class="btn quiet icon" data-start="shot" title="Attach the newest screenshot (Alt+I)" aria-label="Attach the newest screenshot" hidden>${icon('camera')}</button><button type="submit" class="btn primary" id="start-submit" disabled>Start session</button></div></div>
        </div>
        <p class="form-error" id="start-error" role="alert" hidden></p>
        <p class="hint">Claude runs in tmux, in auto mode. Sessions you start with claude-tmux in a terminal show up here too.</p>
      </form>
      <section id="start-past" hidden></section>
    </div>`;
    $('#start-prompt').value = startDraft;
    loadStartRepos();
  }
  drawStartShot();
  renderStartPast();
}

async function loadStartRepos() {
  let list;
  try {
    list = await loadRepos();
  } catch (err) {
    if ($('#start-repos .hint')) $('#start-repos .hint').textContent = errorText(err);
    return;
  }
  const box = $('#start-repos');
  if (!box) return;
  const all = [...new Map(list.map(r => [r.dir, r])).values()];
  if (!all.length) {
    $('.hint', box).textContent = 'No repositories yet: run claude in one, or set roots in the config.';
    return;
  }
  const rest = all.length - MAX_START_REPOS;
  const chips = all.slice(0, MAX_START_REPOS).map((r, i) =>
    `<label title="${esc(r.dir)}"><input type="radio" name="start-dir" value="${esc(r.dir)}"${i ? '' : ' checked'}>${esc(short(r.name))}</label>`).join('');
  box.innerHTML = `<legend class="sr">Repository</legend>${chips}${rest > 0 ? `<button type="button" class="btn" data-start="more">${rest} more</button>` : ''}`;
  $('#start-submit').disabled = false;
}

// Rendering follows every change, so the list is redrawn only when it differs: a redraw drops the focus.
function renderStartPast() {
  const box = $('#start-past');
  const recent = [...past.values()].slice(0, MAX_START_PAST);
  const key = `${recent.map(c => c.id).join()} ${past.size}`;
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.hidden = !recent.length;
  const row = c => {
    const title = pastTitle(c) || 'Untitled';
    return `<li><span><b title="${esc(title)}">${esc(title)}</b><small>${esc([short(c.repo), c.ticket].filter(Boolean).join(', '))} · ${since(c.updatedAt)} ago</small></span>
      <button type="button" class="btn small" data-resume="${esc(c.id)}" aria-label="Resume ${esc(title)}">Resume</button></li>`;
  };
  box.innerHTML = `<h3>Pick up where you left off</h3><ul>${recent.map(row).join('')}</ul>${
    past.size > recent.length ? `<button type="button" class="btn small" data-start="history">All ${past.size} conversations</button>` : ''}`;
}

const startDir = () => $('[name="start-dir"]:checked')?.value;

// moreOptions carries what was filled in here over to the New session dialog.
function moreOptions() {
  if (multi) setMode(false);
  chosen = startDir() || chosen;
  $('#ns-prompt').value = startDraft;
  openModal();
}

async function startHere() {
  const dir = startDir();
  const submit = $('#start-submit');
  if (!dir || submit.disabled) return;
  submit.disabled = true;
  $('#start-error').hidden = true;
  try {
    const info = await api('POST', '/api/sessions', { dir, prompt: withShotPath(startShot, startDraft.trim()) });
    startDraft = '';
    startShot = null;
    apply({ session: info, live: false });
    select(info.id);
    toast(`Started ${info.tmuxName}`, 'Running in tmux. It shows up here when it needs you.');
  } catch (err) {
    $('#start-error').textContent = errorText(err);
    $('#start-error').hidden = false;
    submit.disabled = false;
  }
}

$('#pane').addEventListener('input', e => {
  if (e.target.id === 'start-prompt') startDraft = e.target.value;
});
$('#pane').addEventListener('submit', e => {
  if (e.target.id !== 'start-form') return;
  e.preventDefault();
  startHere();
});
$('#pane').addEventListener('click', e => {
  const b = e.target.closest('[data-start], [data-resume]');
  if (!b) return;
  if (b.dataset.start === 'more') moreOptions();
  if (b.dataset.start === 'history') openHistory(true);
  if (b.dataset.start === 'shot') attachShot();
  if (b.dataset.start === 'unshot') {
    startShot = null;
    drawStartShot();
  }
  if (b.dataset.resume && past.has(b.dataset.resume)) resumeConversation(past.get(b.dataset.resume), b);
});
