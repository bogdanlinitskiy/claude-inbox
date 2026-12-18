'use strict';

const overlay = $('#overlay');
// Multi starts the picked number of sessions in each picked repository, as a group (docs/guide.md, "Several
// repositories at once"). picked maps a repository's folder to its number of sessions.
let multi = false;
const picked = new Map();
const maxPerRepo = 9; // internal/session/group.go caps it the same
// Single's repository, a radio in the same in-page list: a native <select> opens an OS popup that can land
// under the cursor while it animates in, and the mouse-up then picks whatever row is there.
let chosen = '';
// The preset the form was last filled from (an index of pageConfig.presets), and what it wrote: typing the ticket
// refills only the fields that still hold the preset's text, never one you changed.
let preset = null;
let presetWrote = { title: '', prompt: '' };
const PRESET_HOLES = /\{(ticket|input)\}/;

async function loadRepos() {
  repoList ??= await api('GET', '/api/repos');
  return repoList;
}

async function openModal() {
  // A native <dialog>: the browser owns the backdrop, the focus trap, Esc, and the inertness of the page
  // behind it, and css/overlay.css animates it in and out with @starting-style.
  overlay.showModal();
  $('#ns-error').hidden = true;
  drawStartShot();
  if (!repoList) {
    $('#ns-repos').innerHTML = '<p class="hint pick-none">Loading…</p>';
    try {
      await loadRepos();
    } catch (err) {
      $('#ns-repos').innerHTML = '';
      showFormError(errorText(err));
      return;
    }
  }
  renderPicker();
  $('#ns-repo-q').focus();
}

// runs splits the list into its runs of one group, in the order the server sends: each run is one heading.
function runs(list) {
  const out = [];
  for (let i = 0; i < list.length;) {
    const title = list[i].group || '';
    let end = i;
    while (end < list.length && (list[end].group || '') === title) end++;
    out.push([title, list.slice(i, end)]);
    i = end;
  }
  return out;
}

// renderPicker draws the repository list: radios for Single, checkboxes for Multi. A workspace runs across
// repositories, so Multi offers only repositories. Each is listed once even when it is under two headings. The
// Multi picks stay visible as chips above the filtered list; Single's pick is named next to the heading.
function renderPicker() {
  renderSubmit();
  if (!repoList) return;
  const q = $('#ns-repo-q').value.trim().toLowerCase();
  const seen = new Set();
  const repos = repoList.filter(r => (!multi || !r.workspace) && !seen.has(r.dir) && seen.add(r.dir));
  if (!multi && !repos.some(r => r.dir === chosen)) chosen = repos[0]?.dir || '';
  const row = r => {
    if (!multi) return `<label class="check"><input type="radio" name="ns-dir" data-dir="${esc(r.dir)}"${r.dir === chosen ? ' checked' : ''}> ${esc(r.name)}</label>`;
    const n = picked.get(r.dir) || 0;
    const dir = esc(r.dir), name = esc(r.name);
    return `<div class="repo-row${n > 1 ? ' several' : ''}"><label class="check"><input type="checkbox" data-dir="${dir}"${n ? ' checked' : ''}> ${name}</label>` +
      (n ? `<span class="stepper" role="group" aria-label="Sessions in ${name}">` +
        `<button type="button" data-step="-1" data-dir="${dir}" aria-label="One session fewer in ${name}">−</button>` +
        `<output aria-live="polite">${n}</output>` +
        `<button type="button" data-step="1" data-dir="${dir}" aria-label="One more session in ${name}"${n >= maxPerRepo ? ' disabled' : ''}>+</button></span>` : '') +
      '</div>';
  };
  const html = runs(repos).map(([title, list]) => {
    const hits = list.filter(r => r.name.toLowerCase().includes(q));
    if (!hits.length) return '';
    return (title ? `<div class="pick-head">${esc(title)}</div>` : '') + hits.map(row).join('');
  }).join('');
  $('#ns-repos').innerHTML = html || `<p class="hint pick-none">${q ? `No repository matches “${esc(q)}”.` : 'No repositories yet: run claude in one, or set roots in the config.'}</p>`;
  const names = new Map(repos.map(r => [r.dir, r.name]));
  $('#ns-chips').innerHTML = !multi ? '' : [...picked].map(([dir, n]) => `<span class="chip">${esc(names.get(dir) || dir)}${n > 1 ? `<b>×${n}</b>` : ''}<button type="button" data-unpick="${esc(dir)}" aria-label="Remove ${esc(names.get(dir) || dir)}">×</button></span>`).join('');
  const coordDir = $('#ns-coord-dir'), keep = coordDir.value;
  coordDir.innerHTML = '<option value="">Holds the repositories</option>' + [...new Set(repoList.map(r => r.dir))].map(d => `<option value="${esc(d)}">${esc(repoList.find(r => r.dir === d).name)}</option>`).join('');
  coordDir.value = keep;
  $('#ns-picked').textContent = multi ? `${picked.size} of ${repos.length}` : names.get(chosen) || '';
}

function renderSubmit() {
  // Sessions sharing a folder need the coordinator to split the work, and cannot each have a worktree on one branch.
  const shared = multi && [...picked.values()].some(n => n > 1);
  const coordinator = $('#ns-coordinator'), worktree = $('#ns-worktree');
  if (shared) {
    coordinator.checked = true;
    worktree.checked = false;
    $('#ns-branch-field').hidden = true;
  }
  coordinator.disabled = shared;
  worktree.disabled = shared;
  $('#ns-coordinator-why').hidden = !shared;
  $('#ns-coord-opts').hidden = !coordinator.checked;
  $('#ns-worktree-why').hidden = !shared;
  const n = [...picked.values()].reduce((sum, c) => sum + c, 0) + (coordinator.checked ? 1 : 0);
  $('#ns-submit').textContent = multi ? `Start ${n} session${n === 1 ? '' : 's'}` : 'Start session';
  $('#ns-prompt-label').textContent = !multi ? 'First message' : $('#ns-coordinator').checked ? 'Task for the coordinator' : 'First message for every session';
}

// setMode switches the form between one session and a group. Both start in the repository folders unless the
// worktree box is ticked.
function setMode(toMulti) {
  multi = toMulti;
  $('#ns-single').setAttribute('aria-selected', String(!multi));
  $('#ns-multi').setAttribute('aria-selected', String(multi));
  $('#ns-repos-label').firstChild.data = multi ? 'Repositories ' : 'Repository ';
  $('#ns-group-opts').hidden = !multi;
  $('#ns-hint').textContent = multi
    ? 'Starts one session per repository, or more with +, all on one ticket, each told about the others and how to message them.'
    : 'Starts Claude Code in its own tmux session, in auto mode. It shows up here and alerts you when it needs you.';
  $('#ns-worktree-label').textContent = multi ? 'Each in a new git worktree, on one branch' : 'Start in a new git worktree';
  $('#ns-worktree').checked = false;
  $('#ns-branch-field').hidden = true;
  renderPicker();
}

// showModal remembers what had focus and gives it back on close, so nothing needs refocusing here.
function closeModal() {
  if (overlay.open) overlay.close();
}

function showFormError(text) {
  const el = $('#ns-error');
  el.textContent = text;
  el.hidden = false;
}

function renderPresets() {
  const list = pageConfig.presets;
  $('#ns-presets').hidden = !list.length;
  $('#ns-preset-list').innerHTML = list.map((p, i) => `<button type="button" class="preset" data-preset="${i}" aria-pressed="${preset === i}" title="${esc(p.prompt || p.title)}">${esc(p.label)}</button>`).join('');
}

// fillPreset writes the preset's title and first message with the Ticket field and its own field in place; a hole
// stays visible, e.g. {ticket}, until that field is filled. With force, it overwrites what you typed too.
function fillPreset(force) {
  const p = pageConfig.presets[preset];
  if (!p) return;
  const ticket = $('#ns-ticket').value.trim(), input = $('#ns-input').value.trim();
  const fill = text => text.replaceAll('{ticket}', ticket || '{ticket}').replaceAll('{input}', input || '{input}');
  for (const field of ['title', 'prompt']) {
    const el = $(`#ns-${field}`);
    if (!force && el.value !== presetWrote[field]) continue;
    el.value = fill(p[field] || '');
    presetWrote[field] = el.value;
  }
}

function pickPreset(i) {
  const p = pageConfig.presets[i];
  preset = i;
  $('#ns-input-field').hidden = !p.input;
  $('#ns-input-label').textContent = p.input || '';
  fillPreset(true);
  const repo = !multi && p.repo && repoList?.find(r => r.name === p.repo);
  if (repo) {
    chosen = repo.dir;
    renderPicker();
  }
  renderPresets();
  const needsTicket = `${p.title || ''}${p.prompt || ''}`.includes('{ticket}') && !$('#ns-ticket').value.trim();
  (p.input ? $('#ns-input') : needsTicket ? $('#ns-ticket') : $('#ns-submit')).focus();
}

function resetPreset() {
  preset = null;
  presetWrote = { title: '', prompt: '' };
  $('#ns-input-field').hidden = true;
  $('#ns-input').value = '';
  renderPresets();
}

$('#ns-preset-list').addEventListener('click', e => {
  const b = e.target.closest('[data-preset]');
  if (b) pickPreset(Number(b.dataset.preset));
});
$('#ns-ticket').addEventListener('input', () => fillPreset(false));
$('#ns-input').addEventListener('input', () => fillPreset(false));

$('#new-session').addEventListener('click', openModal);
$('#ns-single').addEventListener('click', () => { setMode(false); $('#ns-repo-q').focus(); });
$('#ns-multi').addEventListener('click', () => { setMode(true); $('#ns-repo-q').focus(); });
$('#ns-worktree').addEventListener('change', e => {
  $('#ns-branch-field').hidden = !e.target.checked;
  if (e.target.checked) $('#ns-branch').focus();
});
$('#ns-coordinator').addEventListener('change', renderSubmit);
$('#ns-repo-q').addEventListener('input', renderPicker);
// In Single, Enter in the filter picks the first match instead of starting a session in the old pick.
$('#ns-repo-q').addEventListener('keydown', e => {
  if (multi || e.key !== 'Enter') return;
  e.preventDefault();
  $('#ns-repos input')?.click();
});
$('#ns-repos').addEventListener('change', e => {
  const dir = e.target.dataset.dir;
  if (dir === undefined) return;
  if (!multi) {
    // No re-render: it would drop the focus the arrow keys move between the radios.
    chosen = dir;
    $('#ns-picked').textContent = e.target.parentElement.textContent.trim();
    return;
  }
  if (e.target.checked) picked.set(dir, 1); else picked.delete(dir);
  renderPicker();
});
// The stepper re-renders the list, so the focus goes back to the same button, or to the box once it unticks.
$('#ns-repos').addEventListener('click', e => {
  const btn = e.target.closest('[data-step]');
  if (!btn) return;
  const { dir, step } = btn.dataset;
  const n = Math.min((picked.get(dir) || 0) + Number(step), maxPerRepo);
  if (n < 1) picked.delete(dir); else picked.set(dir, n);
  renderPicker();
  const at = `[data-dir="${CSS.escape(dir)}"]`;
  ($(`#ns-repos [data-step="${step}"]${at}:not(:disabled)`) || $(`#ns-repos input${at}`))?.focus();
});
$('#ns-chips').addEventListener('click', e => {
  const dir = e.target.dataset.unpick;
  if (dir === undefined) return;
  picked.delete(dir);
  renderPicker();
});
$('#ns-cancel').addEventListener('click', closeModal);
overlay.addEventListener('click', e => { if (e.target === overlay) closeModal(); });
overlay.addEventListener('click', e => {
  const b = e.target.closest('[data-start="shot"], [data-start="unshot"]');
  if (!b) return;
  if (b.dataset.start === 'shot') {
    attachShot();
    return;
  }
  startShot = null;
  drawStartShot();
});

$('#new-form').addEventListener('submit', async e => {
  e.preventDefault();
  const submit = $('#ns-submit');
  submit.disabled = true;
  const common = {
    ticket: $('#ns-ticket').value.trim(),
    title: $('#ns-title').value.trim(),
    prompt: withShotPath(startShot, $('#ns-prompt').value.trim()),
    model: $('#ns-model').value,
    effort: $('#ns-effort').value,
    worktree: $('#ns-worktree').checked,
    branch: $('#ns-branch').value.trim(),
  };
  try {
    const hole = preset !== null && `${common.title}\n${common.prompt}`.match(PRESET_HOLES);
    if (hole) throw new Error(hole[1] === 'ticket' ? 'Fill in the Ticket field: the title or first message needs it.' : `Fill in ${$('#ns-input-label').textContent || 'the preset’s field'}: the title or first message needs it.`);
    let started;
    if (multi) {
      if (!picked.size) throw new Error('Pick at least one repository.');
      started = await api('POST', '/api/groups', {
        ...common, dirs: [...picked.keys()], counts: Object.fromEntries(picked), coordinator: $('#ns-coordinator').checked, coordinatorModel: $('#ns-coord-model').value, coordinatorDir: $('#ns-coord-dir').value, shareDirs: $('#ns-share').checked,
      });
    } else {
      if (!chosen) throw new Error('Pick a repository.');
      started = [await api('POST', '/api/sessions', { ...common, dir: chosen })];
    }
    closeModal();
    $('#new-form').reset();
    resetPreset();
    picked.clear();
    chosen = '';
    startDraft = '';
    startShot = null;
    drawStartShot();
    setMode(multi);
    for (const info of started) apply({ session: info, live: false });
    select(started[0].id);
    toast(started.length === 1 ? `Started ${started[0].tmuxName}` : `Started ${started.length} sessions`,
      'Running in tmux. It shows up here when it needs you.');
  } catch (err) {
    showFormError(errorText(err));
  } finally {
    submit.disabled = false;
  }
});
