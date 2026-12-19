'use strict';

const actionsOf = list => (list === PRIMARY ? pageConfig.primaryActions : pageConfig.secondaryActions);
const actionKey = (s, list, i) => `${s.id}:${list}:${i}`;
// Every action carries the sigil of the place it acts: > is Claude's own prompt, $ is the shell in the session's
// folder. Together they are what makes the row read as commands rather than tabs or tags, and apart they answer
// the one thing you need before pressing: where does this go. Both are ASCII, so both are in the embedded font
// subsets; a prettier chevron is not, and would be a box on a machine with nothing to fall back to.
const glyph = a => (a.kind === 'run' ? '<span class="glyph sh">$</span>' : '<span class="glyph">&gt;</span>');
const keyHint = a => (a.key ? `<kbd class="act-key" aria-hidden="true">Alt ${esc(a.key.toUpperCase())}</kbd>` : '');

// actionBlocked says why an action cannot act on this session now; empty when it can. The server checks again.
function actionBlocked(s, a) {
  if (a.kind === 'run') {
    if (s.state.kind === 'working') return 'Claude is working in this folder. Run it once the turn ends.';
    return s.dir ? '' : 'The folder of this session is not known.';
  }
  if (!s.inTmux) return 'This session does not run in tmux, so the app cannot type into it.';
  return ['idle', 'done', 'working'].includes(s.state.kind) ? '' : 'Answer the question first: a message would land in it.';
}

// The primary actions on the bar: the pinned ones first, then those used most, by how often each label was sent from
// this browser; config order breaks a tie and keeps their order on the bar, so a chip does not jump while you reach
// for it.
function shownChips() {
  const uses = readSetting('actionUses', {});
  const list = pageConfig.primaryActions;
  const top = list.map((a, i) => i).sort((x, y) => !!list[y].pin - !!list[x].pin || (uses[list[y].label] || 0) - (uses[list[x].label] || 0) || x - y);
  return top.slice(0, SHOWN_CHIPS).sort((x, y) => x - y);
}

function countUse(a) {
  const uses = readSetting('actionUses', {});
  uses[a.label] = (uses[a.label] || 0) + 1;
  writeSetting('actionUses', uses);
}

function actionBarHtml(s) {
  const list = pageConfig.primaryActions;
  if (!list.length) return '';
  const chips = shownChips().map(i => {
    const a = list[i];
    const key = actionKey(s, PRIMARY, i);
    const why = actionBlocked(s, a);
    const running = runningActions.has(key);
    const label = running ? `${a.label}…` : armedAction === key ? `Click again: ${a.label}` : a.label;
    // The Alt key lives in the tooltip and the menu, not on the chip: on the chip it cost a sixth of the bar.
    const tip = why || (a.key ? `${a.text}  (Alt+${a.key.toUpperCase()})` : a.text);
    return `<button type="button" class="chip${armedAction === key ? ' armed' : ''}" data-action="${i}" title="${esc(tip)}"${a.key ? ` aria-keyshortcuts="Alt+${esc(a.key.toUpperCase())}"` : ''}${why || running ? ' disabled' : ''}>${glyph(a)}${esc(label)}</button>`;
  }).join('');
  // The bar sits along the bottom of the composer, so its place says what it is; only a screen reader, which
  // has no place to read, needs the name.
  return `<div class="act-bar" id="act-bar" role="group" aria-label="Actions">${chips}<button type="button" class="chip more" data-act="more-actions" hidden></button></div>`;
}

// fitBar keeps the bar to two rows: the chips that would start a third go behind "+N more", which opens the
// primary list in the menu.
function fitBar() {
  const bar = $('#act-bar');
  if (!bar) return;
  const chips = [...bar.querySelectorAll('[data-action]')];
  const more = $('[data-act="more-actions"]', bar);
  const total = pageConfig.primaryActions.length;
  chips.forEach(c => { c.hidden = false; });
  more.hidden = true;
  // From the bar's own top: the bar moves down as it loses rows.
  const top = el => Math.round(el.getBoundingClientRect().top - bar.getBoundingClientRect().top);
  const tops = [...new Set(chips.map(top))].sort((a, b) => a - b);
  if (tops.length <= 2 && chips.length === total) return;
  // Chips on one row leave the second row to "+N more", rather than giving up a chip to keep it beside them.
  const lastRow = tops[1] ?? Infinity;
  let shown = chips.filter(c => top(c) <= lastRow).length;
  chips.forEach((c, i) => { c.hidden = i >= shown; });
  more.hidden = false;
  for (;;) {
    more.textContent = `+${(total - shown).toLocaleString()} more`;
    if (top(more) <= lastRow || shown === 0) return;
    shown -= 1;
    chips[shown].hidden = true;
  }
}

function refreshActions() {
  const s = sessions.get(selectedId);
  if (s) renderReply(s);
  if (menu) renderMenuItems();
}

function arm(key) {
  armedAction = key;
  refreshActions();
  setTimeout(() => { if (armedAction === key) { armedAction = null; refreshActions(); } }, CLOSE_ARM_MS);
}

// activate acts on the session, or first waits for the second click a confirm action needs. An action with an
// input comes here from the menu's field only.
function activate(s, list, i, input = '') {
  const a = actionsOf(list)[i];
  if (!a) return;
  const why = actionBlocked(s, a);
  if (why) {
    toast(`${a.label} is not available`, why);
    return;
  }
  const key = actionKey(s, list, i);
  if (a.confirm && armedAction !== key) {
    arm(key);
    return;
  }
  armedAction = null;
  closeMenu();
  if (list === PRIMARY) countUse(a);
  perform(s, list, i, a, input);
}

async function perform(s, list, i, a, input) {
  const key = actionKey(s, list, i);
  if (runningActions.has(key)) return;
  runningActions.add(key);
  refreshActions();
  try {
    const res = await api('POST', `/api/session/${encodeURIComponent(s.id)}/action`, { list, index: i, input });
    if (res.session) apply({ session: res.session, live: false });
    if (res.run) {
      const r = res.run;
      const status = r.timedOut ? 'stopped: took too long' : `exit ${r.exitCode}`;
      const lines = r.output.trimEnd().split('\n').slice(-RUN_TOAST_LINES).join('\n');
      toast(`${a.label} · ${short(s.repo)} · ${status}`, lines || '(no output)', null, RUN_TOAST_MS);
    }
  } catch (err) {
    toast(`${a.label} failed`, errorText(err));
  } finally {
    runningActions.delete(key);
    refreshActions();
  }
}

// openMenu shows a list in the menu under (secondary) or over (primary) its button. With only, it shows that one
// action with its input field: a primary chip that needs an input.
function openMenu(list, anchor, only) {
  const s = sessions.get(selectedId);
  if (!s || !anchor) return;
  // By selector, not element: the header and the bar are redrawn while the menu is open.
  const anchorSel = only !== undefined ? `[data-action="${only}"]` : list === PRIMARY ? '[data-act="more-actions"]' : '#open-session-menu';
  menu = { list, sessionId: s.id, query: '', sel: 0, inputIndex: only ?? null, inputValue: '', only, anchorSel };
  const box = $('#act-menu');
  const search = only === undefined
    ? `<div class="search"><input id="act-search" type="search" placeholder="Search actions…" aria-label="Search actions" autocomplete="off"><span class="cnt" id="act-count"></span></div>`
    : '';
  box.innerHTML = `${list === PRIMARY ? '<div class="head">Primary actions</div>' : ''}${search}<div class="items" id="act-items" role="listbox" aria-label="Actions"></div><div class="foot" id="act-foot"></div>`;
  box.hidden = false;
  placeMenu();
  renderMenuItems();
  if (only === undefined) $('#act-search').focus();
  else if (actionsOf(list)[only]?.suggest === SUGGEST_PULLS) loadPulls(s);
}

// placeMenu puts the menu under its button (secondary) or over it (primary), right edges aligned.
function placeMenu() {
  const anchor = menu && document.querySelector(menu.anchorSel);
  if (!anchor) return;
  const box = $('#act-menu');
  const r = anchor.getBoundingClientRect();
  box.style.right = `${Math.max(8, innerWidth - r.right)}px`;
  box.style.top = menu.list === PRIMARY ? 'auto' : `${r.bottom + 6}px`;
  box.style.bottom = menu.list === PRIMARY ? `${innerHeight - r.top + 6}px` : 'auto';
}

function closeMenu() {
  menu = null;
  $('#act-menu').hidden = true;
}

function menuWords() {
  return menu.query.toLowerCase().split(/\s+/).filter(Boolean);
}

function menuMatches() {
  const all = actionsOf(menu.list).map((a, i) => ({ a, i }));
  if (menu.only !== undefined) return all.filter(m => m.i === menu.only);
  const words = menuWords();
  return all.filter(({ a }) => {
    const text = `${a.label} ${a.text}`.toLowerCase();
    return words.every(w => text.includes(w));
  });
}

const escapeRegExp = w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function highlight(text, words) {
  if (!words.length) return esc(text);
  const re = new RegExp(`(${words.map(escapeRegExp).join('|')})`, 'gi');
  return text.split(re).map((part, i) => (i % 2 ? `<mark>${esc(part)}</mark>` : esc(part))).join('');
}

// renderMenuItems redraws the rows only, so the search box keeps its focus and caret while typing.
function renderMenuItems() {
  const s = sessions.get(menu.sessionId);
  if (!s) {
    closeMenu();
    return;
  }
  const all = actionsOf(menu.list);
  const matches = menuMatches();
  menu.sel = Math.min(menu.sel, Math.max(0, matches.length - 1));
  const words = menuWords();
  $('#act-items').innerHTML = matches.slice(0, MAX_MENU_ROWS).map(({ a, i }, n) => {
    const key = actionKey(s, menu.list, i);
    const why = actionBlocked(s, a);
    const side = `${keyHint(a)}${a.confirm ? '<kbd>asks first</kbd>' : ''}<span class="kind ${a.kind}">${a.kind}</span>`;
    const note = why || (armedAction === key ? `Press Enter or click again to ${a.kind === 'run' ? 'run' : 'send'} it.` : '');
    const input = menu.inputIndex === i
      ? `<form class="inp" data-input-form="${i}"><input id="act-input" placeholder="${esc(a.input)}" aria-label="${esc(a.input)}" autocomplete="off"><button class="btn small primary" type="submit">${a.kind === 'run' ? 'Run' : 'Send'}</button></form>${suggestHtml(a)}`
      : '';
    return `<div class="mi${n === menu.sel ? ' hl' : ''}${why ? ' off' : ''}" data-menu-index="${i}" role="option" aria-selected="${n === menu.sel}">
      <b>${highlight(a.label, words)}</b><span class="sub">${highlight(a.text, words)}</span><span class="side">${side}</span>
      ${note ? `<span class="why">${esc(note)}</span>` : ''}${input}</div>`;
  }).join('') || '<div class="none">Nothing matches.</div>';
  const count = $('#act-count');
  if (count) count.textContent = menu.query ? `${matches.length.toLocaleString()} of ${all.length.toLocaleString()}` : `${all.length.toLocaleString()} actions`;
  const cut = matches.length > MAX_MENU_ROWS ? `The first ${MAX_MENU_ROWS} are shown; type to narrow. ` : '';
  const pick = menu.only === undefined ? '<kbd>↑</kbd><kbd>↓</kbd> pick · ' : '';
  $('#act-foot').innerHTML = `${esc(cut)}${pick}<kbd>Enter</kbd> act · <kbd>Esc</kbd> close`;
  const field = $('#act-input');
  if (field) {
    field.value = menu.inputValue;
    field.focus();
  }
  $('#act-items .mi.hl')?.scrollIntoView({ block: 'nearest' });
}

// suggestHtml lists what an action's input offers to pick; a pick fills the field, Send still sends it.
function suggestHtml(a) {
  if (a.suggest !== SUGGEST_PULLS) return '';
  const p = menu.pulls;
  if (!p) return '<div class="suggest muted">Finding the pull requests of this ticket…</div>';
  if (p.error) return `<div class="suggest muted">${esc(p.error)}</div>`;
  if (!p.list.length) return '<div class="suggest muted">No pull request names this ticket.</div>';
  return `<div class="suggest" role="group" aria-label="Pull requests of this ticket">${p.list.map(pr => `<button type="button" class="pick-pr" data-pick-input="${esc(pr.ref)}">
    <b>${esc(pr.ref)}</b><span class="t">${esc(pr.title)}</span><span class="st st-${esc(pr.state)}">${esc(pr.state)}</span></button>`).join('')}</div>`;
}

async function loadPulls(s) {
  const m = menu;
  try {
    m.pulls = { list: await api('GET', `/api/session/${encodeURIComponent(s.id)}/pulls`) };
  } catch (err) {
    m.pulls = { list: [], error: errorText(err) };
  }
  if (menu === m) renderMenuItems();
}

// actByKey acts with the action whose key is key, primary first.
function actByKey(key) {
  const s = sessions.get(selectedId);
  if (!s) return false;
  for (const list of [PRIMARY, SECONDARY]) {
    const i = actionsOf(list).findIndex(a => a.key === key);
    if (i < 0) continue;
    runAction(s, list, i);
    return true;
  }
  return false;
}

// runAction acts with an action that was picked away from its own button. One with an input opens its field, and one
// that asks first asks in the menu when its button is not on screen.
function runAction(s, list, i) {
  const a = actionsOf(list)[i];
  const chip = list === PRIMARY && document.querySelector(`#act-bar [data-action="${i}"]:not([hidden])`);
  const asks = a.confirm && !chip && armedAction !== actionKey(s, list, i);
  if (!a.input && !asks) {
    activate(s, list, i);
  } else if (chip) {
    openMenu(PRIMARY, chip, i);
  } else {
    // A chip that does not fit is behind "+N more", which is then shown.
    openMenu(list, document.querySelector(list === PRIMARY ? '[data-act="more-actions"]' : '#open-session-menu'));
    if (menu) pickInMenu(i);
  }
}

function pickInMenu(i) {
  const s = sessions.get(menu.sessionId);
  if (!s) return;
  const a = actionsOf(menu.list)[i];
  if (a?.input && menu.inputIndex !== i) {
    menu.inputIndex = i;
    menu.inputValue = '';
    menu.pulls = null;
    renderMenuItems();
    if (a.suggest === SUGGEST_PULLS) loadPulls(s);
    return;
  }
  if (a?.input && !menu.inputValue.trim()) {
    $('#act-input')?.focus();
    return;
  }
  activate(s, menu.list, i, a?.input ? menu.inputValue : '');
}

const actMenu = $('#act-menu');

actMenu.addEventListener('input', e => {
  if (e.target.id === 'act-search') {
    menu.query = e.target.value;
    menu.sel = 0;
    menu.inputIndex = null;
    renderMenuItems();
  } else if (e.target.id === 'act-input') {
    menu.inputValue = e.target.value;
  }
});

actMenu.addEventListener('keydown', e => {
  if (!menu) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    if (e.target.id === 'act-input' && menu.only === undefined) {
      menu.inputIndex = null;
      renderMenuItems();
      $('#act-search').focus();
    } else {
      closeMenu();
    }
    return;
  }
  if (e.target.id !== 'act-search') return;
  const matches = menuMatches().slice(0, MAX_MENU_ROWS);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    menu.sel = Math.max(0, Math.min(matches.length - 1, menu.sel + (e.key === 'ArrowDown' ? 1 : -1)));
    renderMenuItems();
  } else if (e.key === 'Enter' && matches[menu.sel]) {
    e.preventDefault();
    pickInMenu(matches[menu.sel].i);
  }
});

actMenu.addEventListener('submit', e => {
  e.preventDefault();
  pickInMenu(Number(e.target.dataset.inputForm));
});

actMenu.addEventListener('click', e => {
  const pick = e.target.closest('[data-pick-input]');
  if (pick) {
    menu.inputValue = pick.dataset.pickInput;
    renderMenuItems();
    return;
  }
  const row = e.target.closest('.mi');
  if (!row || e.target.closest('form') || row.classList.contains('off')) return;
  const i = Number(row.dataset.menuIndex);
  menu.sel = menuMatches().findIndex(m => m.i === i);
  pickInMenu(i);
});

document.addEventListener('mousedown', e => {
  if (menu && !actMenu.contains(e.target) && !e.target.closest('[data-act="more-actions"], [data-action]')) closeMenu();
});

addEventListener('resize', placeMenu);

// Fit the bar when the reply area changes width (window resize, narrow screen showing the detail).
let barWidth = 0;
new ResizeObserver(entries => {
  const width = Math.round(entries[entries.length - 1].contentRect.width);
  if (width === barWidth) return;
  barWidth = width;
  fitBar();
}).observe($('#reply'));
