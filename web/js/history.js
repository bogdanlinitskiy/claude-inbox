'use strict';

function openHistory(on) {
  showHistory = on;
  // History is past conversations, which the ticket view does not narrow; leaving it set would reapply it
  // silently on the way back.
  ticketFilter = null;
  if (on) {
    loadPast();
    $('#main').classList.remove('show-detail');
  }
  render();
  if (on) $('#h-search').focus();
}

$('#open-history').addEventListener('click', () => openHistory(!showHistory));

async function loadPast() {
  try {
    const list = await api('GET', '/api/conversations');
    past.clear();
    for (const c of list) past.set(c.id, c);
    pastLoaded = true;
    // A link to a conversation that only History holds is followed once History has loaded.
    if (linkedId && past.has(linkedId)) {
      const id = linkedId;
      linkedId = null;
      select(id);
    }
  } catch (err) {
    toast('Could not load History', errorText(err));
  }
  render();
}

function pastList() {
  const words = pastQuery.toLowerCase().split(/\s+/).filter(Boolean);
  return [...past.values()].filter(c => {
    const text = [c.title, c.name, c.prompt, c.repo, c.ticket, c.branch, c.dir].join(' ').toLowerCase();
    return words.every(w => text.includes(w));
  });
}

// pastTitle is the name the conversation last had as a card here, which a title Claude Code saved earlier would hide.
const pastTitle = c => c.name || c.title;

function pastRowHtml(c) {
  const repo = short(c.repo) || 'unknown folder';
  return `<button type="button" class="row" data-id="${esc(c.id)}" aria-current="${c.id === selectedId}">
    ${icon('chat')}<span class="row-main">
      <span class="row-head"><span class="row-title">${esc(pastTitle(c) || repo)}</span><span class="age">${since(c.updatedAt)}</span></span>
      <span class="row-text">${esc([repo, c.ticket].filter(Boolean).join(' \u00b7 '))}</span>
    </span>
  </button>`;
}

function renderHistoryList() {
  const list = $('#list');
  if (!$('#h-rows')) list.innerHTML = '<div id="h-rows"></div>';
  const rows = pastList();
  const empty = !pastLoaded ? 'Loading…' : past.size ? 'Nothing matches.' : EMPTY.history;
  $('#h-rows').innerHTML = rows.length
    ? dayGroups(rows).map(([day, list]) => `<section class="group" aria-label="${day}">
        <div class="g-head"><span>${day}</span><span>${list.length}</span></div>
        ${list.map(pastRowHtml).join('')}
      </section>`).join('')
    : emptyHtml(empty);
}

// dayGroups splits conversations, latest first, into Today, Yesterday, This week and Older, by local days.
function dayGroups(rows) {
  const today = new Date().setHours(0, 0, 0, 0);
  const DAY = 24 * 60 * 60 * SEC;
  const dayOf = c => {
    const at = parseTime(c.updatedAt);
    if (at >= today) return 'Today';
    if (at >= today - DAY) return 'Yesterday';
    return at >= today - 6 * DAY ? 'This week' : 'Older';
  };
  const groups = new Map();
  for (const c of rows) {
    const day = dayOf(c);
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day).push(c);
  }
  return [...groups.entries()];
}

function renderPastDetail(c) {
  $('#detail').classList.remove('empty');
  const facts = [short(c.repo), c.ticket, c.branch !== 'HEAD' && c.branch, c.dir].filter(Boolean).join(' \u00b7 ');
  drawHead(`${BACK}<h2 title="${esc(facts)}">${esc(pastTitle(c) || short(c.repo))}</h2>${stateHtml(KIND.ended)}
    <div class="d-tools"><button type="button" class="btn" data-act="resume-conversation">Resume</button></div>`, tabsHtml(['conversation'], 'conversation'));
  labelPane('conversation');
  $('#reply').innerHTML = '';
  replyKey = '';
  const key = `${c.id}:conversation`;
  if (key !== paneKey) {
    unmountTerminal();
    paneKey = key;
    mountThread(c.id);
  }
}

async function resumeConversation(c, button) {
  button.disabled = true;
  try {
    const info = await api('POST', `/api/conversation/${encodeURIComponent(c.id)}/resume`);
    past.delete(c.id);
    showHistory = false;
    ticketFilter = null;
    apply({ session: info, live: false });
    select(info.id);
    toast(`Resumed in ${info.tmuxName}`, 'Running in tmux. It shows up here when it needs you.');
  } catch (err) {
    toast('Could not resume', errorText(err));
    button.disabled = false;
  }
}

$('#h-search').addEventListener('input', e => {
  pastQuery = e.target.value;
  renderList();
});
