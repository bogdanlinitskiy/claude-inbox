'use strict';

function render() {
  syncOpenSession();
  renderTitle();
  renderSide();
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

function renderTitle() {
  const n = [...sessions.values()].filter(needs).length;
  const title = openName ? `${openName} · ${TITLE}` : TITLE;
  document.title = n ? `(${n}) ${title}` : title;
  announceNeeds(n);
}

// The History search takes the place of New session while past conversations are listed.
function renderSide() {
  $('#new-session').hidden = showHistory;
  $('#h-search').hidden = !showHistory;
  $('#open-history').setAttribute('aria-pressed', String(showHistory));
}

// announceNeeds says out loud what the amber heading says on screen. Only a change is announced: a screen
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

// An empty state is either one of EMPTY, or a passing line such as "Loading…".
function emptyHtml(e) {
  return typeof e === 'string'
    ? `<div class="empty-list">${esc(e)}</div>`
    : `<div class="empty-list"><b>${esc(e.head)}</b><span>${esc(e.body)}</span></div>`;
}

function toneOf(s) {
  if (needs(s)) return s.state.failed || s.state.stalled ? 'r-fail' : 'r-needs';
  if (s.state.kind === 'working') return 'r-work';
  return s.state.kind === 'done' && !s.state.failed ? 'r-done' : '';
}

// rowTextHtml is a row's second line: what the session waits for, then what it says, or the command it runs. A
// state the line does not spell out is still said to a screen reader, which cannot see the icon.
function rowTextHtml(s) {
  const st = s.state;
  const state = stateOf(s);
  const loud = needs(s) || st.failed || st.kind === 'unknown';
  const word = `<span class="${loud ? 'k' : 'sr'}">${esc(state.label)}${loud ? '' : ': '}</span>`;
  let text = esc(summary(s));
  // A command says what it is for in Claude's words when it gave them; the command itself only otherwise.
  if (st.kind === 'working' && !st.stalled && st.command) text = st.description ? esc(st.description) : `<code>${esc(st.command)}</code>`;
  if (st.kind === 'permission' && st.permission?.tool === 'Bash') text = st.permission.description ? esc(st.permission.description) : `<code>${esc(st.permission.detail)}</code>`;
  return `<span class="row-text">${word}${text}</span>`;
}

// A row is the icon of its state and two lines: which session, then its state in words.
function rowShell(s, name, title, aside, marks) {
  return `<button type="button" class="row ${toneOf(s)}" data-id="${esc(s.id)}" aria-current="${s.id === selectedId}">
    ${icon(stateOf(s).icon)}<span class="row-main">
      <span class="row-head"><span class="row-title" title="${esc(title)}">${esc(name)}</span>${aside}${marks}<span class="age">${since(s.state.changedAt)}</span></span>
      ${rowTextHtml(s)}
    </span>
  </button>`;
}

const notSent = s => (s.delivery === 'failed' ? '<span class="row-flag">Not sent</span>' : '');

function rowHtml(s) {
  if (s.group) return groupRowHtml(s);
  // A span, not a button: a button inside a button is invalid. The list's click handler reads the attribute,
  // and the keyboard reaches the same thing with t on the selected row.
  const tix = s.ticket && tixCount.get(s.ticket) > 1
    ? `<span class="row-tix" data-ticket="${esc(s.ticket)}" title="Show only ${esc(s.ticket)}">${esc(s.ticket)}</span>`
    : '';
  // The title is what tells two sessions in one repository apart, so it leads the row; without one, the
  // repository takes its place, as in the detail header.
  const repo = short(s.repo) || 'unknown folder';
  const name = s.title || repo;
  const aside = s.title ? `<span class="row-repo" title="${esc([repo, s.branch].filter(Boolean).join(' \u00b7 '))}">${esc(repo)}</span>` : '';
  return rowShell(s, name, name, aside, notSent(s) + tix);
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
  return rowShell(s, name, s.tmuxName, aside, notSent(s));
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
    ${icon('chevron')}<b>${esc([lead.ticket || 'Group', lead.title].filter(Boolean).join(' \u00b7 '))}</b>
    <span class="gg-mix"${branch ? ` title="${esc(branch)}"` : ''}>${g.members.length} sessions${mix ? ` \u00b7 ${mix}` : ''}</span>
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
    <b>${esc(ticketFilter)}</b><span>${total} ${total === 1 ? 'session' : 'sessions'}${mix ? ` \u00b7 ${esc(mix)}` : ''}</span>
    <button type="button" class="btn small" data-act="clear-ticket">Show all</button>
  </div>`;
}

function renderList() {
  if (showHistory) {
    renderHistoryList();
    return;
  }
  const list = $('#list');
  tixCount = ticketCount();
  const blocks = railBlocks();
  const scope = ticketFilter ? scopeHtml() : '';
  list.innerHTML = scope + (blocks.length ? blocks.map(b => (b.group
    ? `<section class="group sgroup" role="group" aria-label="${esc(`Group ${b.group.lead.ticket || ''}`)}">${groupHeadHtml(b.group)}${b.list.map(rowHtml).join('')}</section>`
    : `<section class="group" role="group" aria-label="${esc(b.label)}">
      <div class="g-head g-${b.key}"><span>${esc(b.label)}</span><span>${b.list.length}</span></div>
      ${b.list.map(rowHtml).join('')}
    </section>`)).join('') : emptyHtml(ticketFilter ? `No session is on ${ticketFilter} any more.` : EMPTY.live));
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
  const empty = !sessions.size && !showHistory;
  const start = loaded && !s && !c && !soloLink() && (empty || !!startDraft.trim());
  $('#main').classList.toggle('start', start && empty);
  if (!s && c) {
    leaveFull();
    renderPastDetail(c);
    return;
  }
  if (!s) {
    unmountTerminal();
    leaveFull();
    paneKey = '';
    headKey = '';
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
      : `<div class="empty-detail"><b>Nothing selected</b><span>${showHistory ? 'Pick a conversation from the list to read it, or to resume it.' : 'Pick a session from the list, or start one with New session.'}</span></div>`;
    return;
  }
  detail.classList.remove('empty');
  if (!s.inTmux) leaveFull();
  const tab = currentTab(s);
  // Changes stream in while the title is edited; redrawing the head would throw the typed text away.
  if (!(renamingId === s.id && $('#rename-input'))) drawHead(headHtml(s), tabsHtml(tabsOf(s), tab));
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
    } else if (tab === 'conversation') {
      unmountTerminal();
      mountThread(s.claudeSessionId);
    } else {
      mountTerminal(s);
    }
  } else if (tab === 'group') {
    // Any change may be a member moving on or a message arriving, so the open Group tab follows along.
    loadGroup(s);
  } else if (tab === 'conversation') {
    followThread(s.claudeSessionId);
  }
}

// drawHead redraws the header and the tabs only when they changed: every update of any session renders, and a redraw
// takes the focus off their buttons.
function drawHead(head, tabList) {
  if (head + tabList === headKey) return;
  headKey = head + tabList;
  const at = document.activeElement?.closest('#d-head button, #tabs button');
  $('#d-head').innerHTML = head;
  $('#tabs').innerHTML = tabList;
  if (at) (at.id ? document.getElementById(at.id) : $(`#d-head [data-act="${at.dataset.act}"]`))?.focus();
}

// A session outside tmux has no terminal the app can attach to.
function tabsOf(s) {
  const list = s.inTmux ? ['terminal', 'conversation', 'diff'] : ['conversation', 'diff'];
  return s.group ? [...list, 'group'] : list;
}

function currentTab(s) {
  if (isFull()) return 'terminal';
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
  $('#rename-input')?.select();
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

const stateHtml = k => `<span class="state ${k.cls}">${icon(k.icon)}${esc(k.label)}</span>`;

const BACK = `<button type="button" class="btn quiet icon back" data-act="back" aria-label="All sessions">${icon('back')}</button>`;

// The header is the title, the state and the full-screen button; everything you do to the session is in one menu.
function headHtml(s) {
  if (isFull()) return fullHeadHtml(s);
  // Stop sits next to the state it ends, away from Send.
  const stop = s.inTmux && s.state.kind === 'working' ? `<button type="button" class="btn small" data-act="interrupt" title="Stop the current step">${icon('stop')}Stop</button>` : '';
  return `${BACK}${titleHtml(s)}${stateHtml(stateOf(s))}${stop}
    <div class="d-tools">
      ${s.inTmux ? `<button type="button" class="btn quiet" data-act="full" title="Full-screen terminal (Ctrl+Shift+F)" aria-label="Full-screen terminal">${icon('full')}<span class="label">Full-screen terminal</span></button>` : ''}
      <button type="button" class="btn quiet icon" id="open-session-menu" popovertarget="session-menu" aria-label="Session menu" title="Session menu">${icon('dots')}</button>
    </div>`;
}

// factsHtml is what the menu says about the session: the facts you look up, not the ones you watch.
function factsHtml(s) {
  const facts = [
    s.ticket, s.branch, s.worktree ? 'worktree' : '',
    s.group ? `${s.role} in a group of ${groupSize(s.group)}` : '',
    s.discovered ? `started outside the app${s.inTmux ? '' : ', not in tmux'}` : '',
    s.state.permissionMode && s.state.permissionMode !== 'auto' ? `${s.state.permissionMode} mode` : '',
  ].filter(Boolean).map(esc);
  return `<p>${[...facts, `started ${since(s.createdAt)} ago`].join(' \u00b7 ')}</p><p title="${esc(s.tmuxName || '')}">${esc(s.dir)}</p>`;
}

function renderSessionMenu() {
  const s = sessions.get(selectedId);
  if (!s) return;
  const item = (act, label, cls = '', side = '') => `<button type="button" data-act="${act}"${cls ? ` class="${cls}"` : ''}>${label}${side}</button>`;
  const armed = closeArmed === s.id;
  const close = s.discovered ? item('close', 'Hide from the list')
    : item('close', armed ? 'Click again to close' : 'Close session', `danger${armed ? ' armed' : ''}`);
  $('#session-menu').innerHTML = item('rename', 'Rename')
    + (s.group ? '' : item('pin', s.pinned ? 'Unpin' : 'Pin to top'))
    + (pageConfig.ide ? item('ide', 'Open in IDE') : '')
    + item('changes', 'Show changes')
    + (pageConfig.secondaryActions.length ? item('actions', 'Actions', '', '<kbd>.</kbd>') : '')
    + `<hr>${close}<hr>${factsHtml(s)}`;
}
