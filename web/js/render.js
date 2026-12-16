'use strict';

function render() {
  syncOpenSession();
  renderCounts();
  renderList();
  renderDetail();
}

// The open session's name (what the list shows) goes into the page title and to the embedding page, whose window
// title the activity recorder logs with every click and typed message.
let openName = null;
let postedSession = '';
function syncOpenSession() {
  const s = sessions.get(selectedId) ?? past.get(selectedId);
  openName = s ? s.title || short(s.repo || '') || 'unknown folder' : null;
  const key = JSON.stringify([s?.id ?? null, openName]);
  if (!inFrame || key === postedSession) return;
  postedSession = key;
  window.parent.postMessage({ type: 'inbox:session', id: s?.id ?? null, title: openName }, pageConfig.embedOrigin || '*');
}

function renderCounts() {
  const c = { all: sessions.size, needs: 0, working: 0, done: 0, history: past.size };
  for (const s of sessions.values()) c[group(s)] += 1;
  for (const k of Object.keys(c)) $(`#c-${k}`).textContent = c[k];
  const title = openName ? `${openName} · ${TITLE}` : TITLE;
  document.title = c.needs ? `(${c.needs}) ${title}` : title;
  announceNeeds(c.needs);
  renderSearch();
  // .has colours a filter's count in its own state colour, so the top bar reports the board: a grey row of
  // zeroes when nothing is live, one amber dot the moment a session blocks.
  document.querySelectorAll('.filter').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.filter === filter));
    b.classList.toggle('has', c[b.dataset.filter] > 0);
  });
}

// The live filter and the History search share the top of the rail; the open view picks which one shows.
function renderSearch() {
  $('#q').hidden = filter === 'history';
  $('#h-search').hidden = filter !== 'history';
}

// announceNeeds says out loud what the amber count says on screen. Only a change is announced: a screen
// reader repeating the same sentence on every event would bury everything else the page says.
// Nothing is announced before the first load: an empty map would read as "No sessions need you."
let announced = -1;
let loaded = false;
function announceNeeds(n) {
  if (!loaded || n === announced) return;
  announced = n;
  const el = $('#live-status');
  if (!el) return;
  el.textContent = n === 0 ? 'No sessions need you.'
    : n === 1 ? '1 session needs you.'
    : `${n} sessions need you.`;
}

// An empty state is either one of the five above, or a passing line such as "Loading…".
function emptyHtml(e) {
  return typeof e === 'string'
    ? `<div class="empty-list">${esc(e)}</div>`
    : `<div class="empty-list"><b>${esc(e.head)}</b><span>${esc(e.body)}</span></div>`;
}

function toneOf(s) {
  if (needs(s)) return s.state.failed || s.state.stalled ? 'r-fail' : 'r-needs';
  if (s.state.failed) return 'r-off';
  return s.state.kind === 'working' ? 'r-work' : 'r-done';
}

// rowTextHtml is a row's second line: what the session waits for, then what it says, or the command it runs. A
// state the line does not spell out is still said to a screen reader, which cannot see the stripe.
function rowTextHtml(s) {
  const st = s.state;
  const state = stateOf(s);
  const loud = needs(s) || st.failed || st.kind === 'unknown';
  const word = loud ? `<span class="k ${state.cls.replace('s-', 'k-')}">${esc(state.label)}</span>` : `<span class="sr">${esc(state.label)}: </span>`;
  let text = esc(summary(s));
  if (st.kind === 'working' && !st.stalled && st.command) text = `<code>${esc(st.command)}</code>`;
  if (st.kind === 'permission' && st.permission?.tool === 'Bash') text = esc(st.permission.detail);
  return `<span class="row-text">${word}${text}</span>`;
}

// A row is two lines: which session, then its state in words. The branch is in the detail header, and here in the
// repository's tooltip.
function rowShell(s, cls, name, title, aside, marks) {
  return `<button type="button" class="row ${cls}" data-id="${esc(s.id)}" aria-current="${s.id === selectedId}">
    <span class="row-head"><span class="row-title" title="${esc(title)}">${esc(name)}</span>${aside}${marks}<span class="age">${since(s.state.changedAt)}</span></span>
    ${rowTextHtml(s)}
  </button>`;
}

const notSent = s => (s.delivery === 'failed' ? '<span class="row-flag">Not sent</span>' : '');

function rowHtml(s) {
  if (s.group) return groupRowHtml(s);
  // A span, not a button: a button inside a button is invalid. The rail's click handler reads the attribute,
  // and the keyboard reaches the same thing with t on the selected row.
  const tix = s.ticket && tixCount.get(s.ticket) > 1
    ? `<span class="row-tix" data-ticket="${esc(s.ticket)}" title="Show only ${esc(s.ticket)}">${esc(s.ticket)}</span>`
    : '';
  const tag = (s.discovered ? `<span class="row-tag" title="Started outside the app${s.inTmux ? ', in tmux' : ''}">yours</span>` : '')
    + (s.worktree ? `<span class="row-tag" title="${esc(s.dir)}">worktree</span>` : '');
  // The title is what tells two sessions in one repository apart, so it leads the row; without one, the
  // repository takes its place, as in the detail header.
  const repo = short(s.repo) || 'unknown folder';
  const name = s.title || repo;
  const aside = s.title ? `<span class="row-repo" title="${esc([repo, s.branch].filter(Boolean).join(' \u00b7 '))}">${esc(repo)}</span>` : '';
  return rowShell(s, toneOf(s), name, name, aside, notSent(s) + tag + tix);
}

// groupNames is what a row inside a group's block is called, and the quieter word beside it: the ticket where
// the members have different ones, else the repository, and the tmux name when that still names two of them.
function groupNames(s) {
  const repo = m => short(m.repo) || 'unknown folder';
  if (s.role === 'coordinator') return ['Coordinator', repo(s)];
  const workers = [...sessions.values()].filter(m => m.group === s.group && m.role !== 'coordinator');
  const byTicket = new Set(workers.map(m => m.ticket || '')).size > 1;
  const nameOf = m => (byTicket && m.ticket) || repo(m);
  const name = nameOf(s);
  if (workers.filter(m => nameOf(m) === name).length > 1) return [s.tmuxName, ''];
  return [name, name === repo(s) ? s.ticket || '' : repo(s)];
}

function groupRowHtml(s) {
  const [name, beside] = groupNames(s);
  const aside = beside ? `<span class="row-repo">${esc(beside)}</span>` : '';
  return rowShell(s, `in-group ${toneOf(s)}`, name, s.tmuxName, aside, notSent(s));
}

// groupHeadHtml heads a group's block: what the group works on, and how its sessions sit across the states. It
// turns amber while one of them needs you, folded or not.
function groupHeadHtml(g) {
  const lead = g.lead;
  const worker = g.members.find(s => s.role !== 'coordinator');
  const branch = worker?.branch || '';
  const mix = [
    g.counts.needs ? `<b>${g.counts.needs} waiting</b>` : '',
    g.counts.working ? `${g.counts.working} working` : '',
    g.counts.done ? `${g.counts.done} done` : '',
  ].filter(Boolean).join(' \u00b7 ');
  const open = !foldedGroups.has(g.id);
  return `<button type="button" class="gg-head${g.counts.needs ? ' gg-wait' : ''}" data-group="${esc(g.id)}" aria-expanded="${open}" title="${open ? 'Fold' : 'Unfold'} this group">
    <span class="gg-chev" aria-hidden="true"></span>
    <span class="gg-tid">${esc(lead.ticket || 'Group')}</span>
    <span class="gg-title">${esc(lead.title || '')}</span>
    <span class="gg-n">${g.members.length}</span>
    <span class="gg-mix">${mix}${branch ? ` \u00b7 <span class="gg-branch">${esc(branch)}</span>` : ''}</span>
  </button>`;
}

// scopeHtml is the ticket view's readout: how that ticket's sessions sit across the three states, stated
// rather than counted off the rows. It counts every session on the ticket, not only the filtered ones.
function scopeHtml() {
  const n = { needs: 0, working: 0, done: 0 };
  let total = 0;
  for (const s of sessions.values()) {
    if ((s.ticket || '') !== ticketFilter) continue;
    n[group(s)] += 1;
    total += 1;
  }
  const mix = [
    n.needs ? `${n.needs} waiting` : '',
    n.working ? `${n.working} working` : '',
    n.done ? `${n.done} done` : '',
  ].filter(Boolean).join(' \u00b7 ');
  return `<div class="scope">
    <span class="tid">${esc(ticketFilter)}</span>
    <span class="scope-n">${total} ${total === 1 ? 'session' : 'sessions'}</span>
    <span class="scope-mix">${esc(mix)}</span>
    <button type="button" class="scope-x" data-act="clear-ticket">Clear</button>
  </div>`;
}

function renderList() {
  if (filter === 'history') {
    renderHistoryList();
    return;
  }
  const list = $('#list');
  tixCount = ticketCount();
  const blocks = railBlocks();
  const scope = ticketFilter ? scopeHtml() : '';
  if (!blocks.length) {
    const text = query ? `Nothing matches “${query}”.`
      : ticketFilter ? `Nothing on ${ticketFilter} matches this filter.`
        : EMPTY[filter];
    list.innerHTML = scope + emptyHtml(text);
    return;
  }
  // One block needs no heading: the pressed filter already names it, except Pinned, which no filter names. The
  // ticket view keeps every heading, because the split across states is the whole point of that view. A group
  // always has its header.
  const heads = blocks.length > 1 || !!ticketFilter || blocks[0].key === 'pinned';
  list.innerHTML = scope + blocks.map(b => b.group
    ? `<section class="group sgroup" role="group" aria-label="${esc(`Group ${b.group.lead.ticket || ''}`)}">${groupHeadHtml(b.group)}${b.list.map(rowHtml).join('')}</section>`
    : `<section class="group" role="group" aria-label="${esc(b.label)}">
      ${heads ? `<div class="g-head g-${b.key}"><span class="g-label">${esc(b.label)}</span><span class="g-count">${b.list.length}</span></div>` : ''}
      ${b.list.map(rowHtml).join('')}
    </section>`).join('');
}

// A framed single session that is not there says so, instead of an empty frame.
const soloEmptyHtml = () => `<div class="empty-detail">${loaded
  ? '<b>This session does not exist</b><span>It was closed or hidden in the Session Inbox, or the link is wrong.</span>'
  : '<b>Loading the session…</b>'}</div>`;

function renderDetail() {
  const s = sessions.get(selectedId);
  const detail = $('#detail');
  const c = past.get(selectedId);
  // Nothing open and nothing to open: the whole space starts a session. A first message being typed there keeps
  // it, also when a session from a terminal shows up meanwhile.
  const empty = !sessions.size && filter !== 'history';
  const start = loaded && !s && !c && !soloLink() && (empty || !!startDraft.trim());
  $('#main').classList.toggle('start', start && empty);
  if (!s && c) {
    renderPastDetail(c);
    return;
  }
  if (!s) {
    unmountTerminal();
    paneKey = '';
    detail.classList.add('empty');
    $('#d-head').innerHTML = '';
    $('#tabs').innerHTML = '';
    $('#reply').innerHTML = '';
    replyKey = '';
    if (start) {
      renderStart();
      return;
    }
    $('#pane').innerHTML = soloLink() ? soloEmptyHtml()
      : `<div class="empty-detail"><b>Nothing selected</b><span>Pick a session on the left, or start one with New session.</span></div>`;
    return;
  }
  detail.classList.remove('empty');
  const tab = currentTab(s);
  // Changes stream in while the title is edited; redrawing the head would throw the typed text away.
  if (!(renamingId === s.id && $('#rename-input'))) $('#d-head').innerHTML = headHtml(s);
  $('#tabs').innerHTML = tabsHtml(tabsOf(s), tab);
  labelPane(tab);
  renderReply(s);

  const key = `${s.id}:${tab}`;
  if (key !== paneKey) {
    paneKey = key;
    if (tab === 'diff') {
      unmountTerminal();
      loadDiff(s);
    } else if (tab === 'group') {
      unmountTerminal();
      loadGroup(s);
    } else {
      mountTerminal(s);
    }
  } else if (tab === 'group') {
    // Any change may be a member moving on or a message arriving, so the open Group tab follows along.
    loadGroup(s);
  }
}

// A session outside tmux has no terminal the app can attach to.
function tabsOf(s) {
  const list = s.inTmux ? ['terminal', 'diff'] : ['diff'];
  return s.group ? [...list, 'group'] : list;
}

function currentTab(s) {
  const list = tabsOf(s);
  return list.includes(tabs.get(s.id)) ? tabs.get(s.id) : list[0];
}

// The WAI-ARIA tabs pattern: each tab names the panel it controls, and only the selected one is a tab stop,
// so Tab leaves the tablist and the arrow keys move inside it (see the keydown handler on #tabs).
const tabsHtml = (list, tab) => list.map(t => `<button type="button" class="tab" role="tab" id="tab-${t}" data-tab="${t}" aria-controls="pane" aria-selected="${t === tab}" tabindex="${t === tab ? 0 : -1}">${TAB_LABEL[t]}</button>`).join('');

// labelPane ties the panel to the tab that opened it, so a screen reader reads the panel with a name.
const labelPane = tab => $('#pane').setAttribute('aria-labelledby', `tab-${tab}`);

function titleHtml(s) {
  const fallback = short(s.repo) || 'unknown folder';
  if (renamingId !== s.id) return `<h2>${esc(s.title || fallback)}</h2>`;
  return `<form class="rename" id="rename-form"><input id="rename-input" value="${esc(s.title)}" placeholder="${esc(fallback)}" aria-label="Session title"></form>`;
}

function startRename(s) {
  renamingId = s.id;
  renderDetail();
  $('#rename-input').select();
}

function cancelRename() {
  if (renamingId === null) return;
  renamingId = null;
  renderDetail();
}

async function saveRename(s, title) {
  renamingId = null;
  try {
    apply({ session: await api('PATCH', `/api/session/${encodeURIComponent(s.id)}`, { title }), live: false });
  } catch (err) {
    toast('Could not rename', errorText(err));
    renderDetail();
  }
}

function headHtml(s) {
  const k = stateOf(s);
  const sinceLabel = sinceWord(s);
  const closeLabel = s.discovered ? 'Hide' : closeArmed === s.id ? 'Click again to close' : 'Close session';
  return `
    <button type="button" class="btn small back" data-act="back">‹ All sessions</button>
    <div class="d-title">
      <span class="tid${s.ticket ? ' ticket' : ''}">${esc(s.ticket || 'No ticket')}</span>${titleHtml(s)}
      <span class="state ${k.cls}">${k.label}</span>
      <div class="d-tools">
        ${pageConfig.secondaryActions.length ? '<button type="button" class="btn small" data-act="actions" aria-haspopup="listbox" title="Actions (.)">Actions <span class="caret"></span></button><span class="act-sep"></span>' : ''}
        ${s.group ? '' : `<button type="button" class="btn small" data-act="pin" title="${s.pinned ? 'Back to its state block' : 'Keep it in Pinned, under Needs you'}">${s.pinned ? 'Unpin' : 'Pin'}</button>`}
        <button type="button" class="btn small" data-act="rename">Rename</button>
        ${pageConfig.ide ? '<button type="button" class="btn small" data-act="ide">Open in IDE</button>' : ''}
        <button type="button" class="btn small${s.discovered ? '' : ' danger'}${closeArmed === s.id ? ' armed' : ''}" data-act="close">${closeLabel}</button>
      </div>
    </div>
    <div class="d-meta">
      ${s.branch ? `<span${s.discovered ? '' : ` title="tmux ${esc(s.tmuxName)}"`}>${esc(s.branch)}</span>` : ''}
      ${s.worktree ? `<span title="${esc(s.dir)}">worktree</span>` : ''}
      ${s.group ? `<span>${esc(s.role)} in a group of ${groupSize(s.group)}</span>` : ''}
      ${s.discovered ? `<span>started outside the app${s.inTmux ? ', in tmux' : ', not in tmux'}</span>` : ''}
      <span>${esc(sinceLabel)} ${since(s.state.changedAt)}</span>
      <span>started ${since(s.createdAt)} ago</span>
      ${s.state.permissionMode && s.state.permissionMode !== 'auto' ? `<span>${esc(s.state.permissionMode)} mode</span>` : ''}
    </div>`;
}
