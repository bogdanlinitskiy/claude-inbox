'use strict';

// Quick search (Ctrl+K): one box over everything you can open or do, so the page itself needs no row of buttons for it.

const quick = $('#quick');
const quickInput = $('#quick-q');
const MAX_QUICK = 60;
// Before anything is typed, the list holds what is live and what starts something, not every past conversation.
const MAX_QUICK_IDLE = 30;

let quickHits = [];
let quickAt = 0;

async function openQuick() {
  closeMenu();
  quickInput.value = '';
  quickAt = 0;
  quick.showModal();
  drawQuick();
  if (repoList) return;
  // "New session in" needs the repositories; without them the rest of the list still works.
  await loadRepos().catch(() => {});
  if (quick.open) drawQuick();
}

// quickItems is everything on offer, in the order it is listed. words is searched besides the title and the note; late
// items show only once something is typed.
function quickItems() {
  const items = [];
  const add = (iconName, title, note, run, more = {}) => items.push({ icon: iconName, title, note, run, words: '', ...more });
  for (const b of [...ordered(), ...sessionGroups()]) {
    for (const s of b.list) {
      const k = stateOf(s);
      const repo = short(s.repo) || 'unknown folder';
      const name = s.group ? groupNames(s).filter(Boolean).join(' · ') : s.title || repo;
      add(k.icon, name, s.title && !s.group ? `${k.label} · ${repo}` : k.label, () => openFromQuick(s.id, false), { tone: k.cls, words: [s.title, s.ticket, s.branch, summary(s)].join(' ') });
    }
  }
  add('plus', 'New session', '', openModal);
  const s = sessions.get(selectedId);
  if (s) {
    const on = s.title || short(s.repo);
    if (s.inTmux) add('full', 'Full screen terminal', on, () => act(s, 'full'));
    const seen = new Set();
    for (const list of [PRIMARY, SECONDARY]) {
      actionsOf(list).forEach((a, i) => {
        if (seen.has(a.label) || actionBlocked(s, a)) return;
        seen.add(a.label);
        add('prompt', a.label, `${a.kind === 'run' ? 'Run' : 'Send'} in ${on}`, () => runAction(s, list, i), { words: a.text });
      });
    }
    tabsOf(s).forEach(t => add('chat', `Show ${TAB_LABEL[t].toLowerCase()}`, on, () => showTab(s, t), { late: true }));
    add('settings', 'Rename', on, () => startRename(s), { late: true });
    if (!s.group) add('settings', s.pinned ? 'Unpin' : 'Pin to top', on, () => act(s, 'pin'), { late: true });
    if (pageConfig.ide) add('settings', 'Open in IDE', on, () => act(s, 'ide'), { late: true });
  }
  const dirs = new Map((repoList || []).map(r => [r.dir, r]));
  for (const r of dirs.values()) add('plus', `New session in ${short(r.name)}`, '', () => newSessionIn(r.dir), { late: true });
  for (const c of past.values()) {
    add('history', pastTitle(c) || short(c.repo), `Past · ${short(c.repo)}`, () => openFromQuick(c.id, true), { late: true, words: [c.prompt, c.ticket, c.branch].join(' ') });
  }
  add('history', 'History', 'Past conversations', () => openHistory(true));
  add('settings', alertsOn ? 'Turn alerts off' : 'Turn alerts on', 'Setting', () => $('#alerts').click());
  add('settings', soundOn ? 'Turn sound off' : 'Turn sound on', 'Setting', () => $('#sound').click());
  if (!document.documentElement.classList.contains('framed')) {
    for (const t of Object.keys(THEME_LABEL)) {
      if (t !== themeChoice) add('settings', `Theme: ${THEME_LABEL[t].toLowerCase()}`, 'Setting', () => setTheme(t), { words: 'dark light' });
    }
  }
  add('settings', 'Keyboard shortcuts', '', () => $('#keys').showPopover());
  return items;
}

// openFromQuick lists what it opens, so the row of the open one is in the sidebar too.
function openFromQuick(id, inHistory) {
  showHistory = inHistory;
  ticketFilter = null;
  select(id);
}

function newSessionIn(dir) {
  if (multi) setMode(false);
  chosen = dir;
  openModal();
}

function drawQuick() {
  const words = quickInput.value.toLowerCase().split(/\s+/).filter(Boolean);
  const all = quickItems();
  const has = (text, w) => text.toLowerCase().includes(w);
  quickHits = words.length
    ? all.filter(x => words.every(w => has(`${x.title} ${x.note} ${x.words}`, w)))
      // What is named so comes before what only mentions it.
      .map(x => [words.every(w => has(x.title, w)) ? 0 : 1, x]).sort((a, b) => a[0] - b[0]).map(([, x]) => x).slice(0, MAX_QUICK)
    : all.filter(x => !x.late).slice(0, MAX_QUICK_IDLE);
  quickAt = Math.max(0, Math.min(quickAt, quickHits.length - 1));
  $('#quick-list').innerHTML = quickHits.map((x, i) => `<li role="option" id="quick-${i}" class="${x.tone || ''}" aria-selected="${i === quickAt}" data-hit="${i}">${icon(x.icon)}<b>${esc(x.title)}</b>${x.note ? `<span>${esc(x.note)}</span>` : ''}</li>`).join('')
    || '<li class="none">Nothing matches. Try a session, a repository or an action.</li>';
  markQuick();
}

function markQuick() {
  $('#quick-list').querySelectorAll('[data-hit]').forEach((li, i) => li.setAttribute('aria-selected', String(i === quickAt)));
  if (quickHits.length) quickInput.setAttribute('aria-activedescendant', `quick-${quickAt}`); else quickInput.removeAttribute('aria-activedescendant');
  $(`#quick-${quickAt}`)?.scrollIntoView({ block: 'nearest' });
}

function runHit(i) {
  const hit = quickHits[i];
  if (!hit) return;
  quick.close();
  hit.run();
}

quickInput.addEventListener('input', () => {
  quickAt = 0;
  drawQuick();
});
quickInput.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!quickHits.length) return;
    quickAt = (quickAt + (e.key === 'ArrowDown' ? 1 : -1) + quickHits.length) % quickHits.length;
    markQuick();
  } else if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault();
    runHit(quickAt);
  }
});
$('#quick-list').addEventListener('click', e => {
  const li = e.target.closest('[data-hit]');
  if (li) runHit(Number(li.dataset.hit));
});
quick.addEventListener('click', e => { if (e.target === quick) quick.close(); });
$('#open-quick').addEventListener('click', openQuick);
