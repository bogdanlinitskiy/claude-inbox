'use strict';

// A link may name a session (#session=<id>), such as another local page's link to a session that waits on you.
// A session that is not loaded yet is selected when it arrives (linkedId). The id may be followed by words joined
// with &; "only" (SOLO_WORD) shows that one session, as a page that frames it wants.
function linkParts() {
  const hash = location.hash.slice(1);
  return hash.startsWith(SESSION_HASH) ? hash.slice(SESSION_HASH.length).split('&') : null;
}

function linkedSession() {
  const parts = linkParts();
  if (!parts) return null;
  try {
    return decodeURIComponent(parts[0]);
  } catch {
    return null;
  }
}

const soloLink = () => !!linkParts()?.slice(1).includes(SOLO_WORD);
// The solo class on <html> is what the style of the single session hangs on (responsive.css).
const syncSolo = () => document.documentElement.classList.toggle('solo', soloLink());

function followLink() {
  const id = linkedSession();
  if (!id || id === selectedId) return;
  linkedId = sessions.has(id) || past.has(id) ? null : id;
  if (!linkedId) select(id);
}

window.addEventListener('hashchange', () => {
  syncSolo();
  followLink();
});

function setConnection(text, down) {
  const el = $('#connection');
  el.textContent = text;
  el.classList.toggle('down', down);
}

async function loadAll() {
  const list = await api('GET', '/api/sessions');
  const seen = new Set(list.map(s => s.id));
  for (const id of [...sessions.keys()]) if (!seen.has(id)) sessions.delete(id);
  for (const s of list) sessions.set(s.id, s);
  // A single session never falls back to the first one of the list: a link to a missing one says so.
  if (!sessions.has(selectedId) && !past.has(selectedId) && !soloLink()) {
    const first = listed()[0];
    selectedId = first ? first.id : null;
  }
  loaded = true;
  render();
  followLink();
  loadPast();
}

function connect() {
  stream = new EventSource('/api/stream');
  stream.addEventListener('change', ev => apply(JSON.parse(ev.data)));
  // Changes missed while disconnected are not replayed, so every (re)connect reloads the list.
  stream.onopen = () => {
    // A working connection needs no word; only a broken one is shown.
    setConnection('', false);
    // The terminal's socket died with the server; the reload below mounts a new one.
    if (term && term.ws.readyState >= WebSocket.CLOSING) paneKey = '';
    loadAll().catch(err => setConnection(errorText(err), true));
  };
  stream.onerror = () => setConnection('Reconnecting to claude-inbox…', true);
}

setInterval(() => {
  const now = Date.now();
  document.querySelectorAll('[data-since]').forEach(n => { n.textContent = fmt(now - Number(n.dataset.since)); });
}, SEC);

async function loadPageConfig() {
  pageConfig = await api('GET', '/api/config');
  pageConfig.primaryActions ??= [];
  pageConfig.secondaryActions ??= [];
  pageConfig.presets ??= [];
  $('#keys-shot').hidden = !pageConfig.screenshots;
  renderPresets();
  followEmbedder(pageConfig.embedOrigin);
  render();
}
