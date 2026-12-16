'use strict';

// Suggestions: / at the start of a message lists the commands Claude Code has there, @ the files of the folder, as
// its own input box does. Picking one only fills it in; sending stays a step of its own.

const SUGGEST_IN = '#reply-input:not([data-single-line]), #ns-prompt, #start-prompt';
const COMMANDS_FRESH_MS = 60 * SEC;
const FILES_WAIT_MS = 120;
// A description is searched only from here on: one or two letters are in nearly all of them.
const MIN_DESCRIPTION_QUERY = 3;
const SUGGEST_GAP = 6;

const suggestBox = $('#suggest');
const suggestList = $('#suggest-list');
const commandsAt = new Map();

let hits = [];
let hitAt = 0;
let asked = null;    // what the list answers: the box, the sign, the text after it and where that starts
let dismissed = '';  // the sign Esc closed the list of; it stays closed until that word is left
let askNo = 0;
let filesTimer = 0;

// placeOf is the part of the request that says whose commands and files are meant, or '' while nothing is picked. The
// files of one repository mean nothing to the others, so several at once get commands only.
function placeOf(input, sign) {
  if (input.id === 'reply-input') return selectedId ? `session=${encodeURIComponent(selectedId)}` : '';
  let dir = startDir();
  if (input.id === 'ns-prompt') dir = !multi ? chosen : sign === '@' && picked.size > 1 ? '' : picked.keys().next().value;
  return dir ? `dir=${encodeURIComponent(dir)}` : '';
}

// askedIn reads the word the caret is in, if it is one to complete.
function askedIn(input) {
  if (input.selectionStart !== input.selectionEnd) return null;
  const before = input.value.slice(0, input.selectionStart);
  const command = before.match(/^\/(\S*)$/);
  if (command) return { input, sign: '/', query: command[1], start: 0 };
  const file = before.match(/(?:^|\s)@(?:"([^"\n]*)|([^\s"]*))$/);
  if (!file) return null;
  const query = file[1] ?? file[2];
  return { input, sign: '@', query, start: before.lastIndexOf('@') };
}

async function commandsOf(place) {
  const known = commandsAt.get(place);
  if (known && Date.now() - known.at < COMMANDS_FRESH_MS) return known.list;
  const list = await api('GET', `/api/commands?${place}`);
  commandsAt.set(place, { at: Date.now(), list });
  return list;
}

// opensScreen: the command shows its answer in the terminal alone, so that is where to look once it is sent. With
// something after its name, such as /model opus, it only does what it says.
async function opensScreen(s, text) {
  const name = text.match(/^\/(\S+)\s*$/)?.[1];
  if (!name) return false;
  const list = await commandsOf(`session=${encodeURIComponent(s.id)}`).catch(() => []);
  return list.some(c => c.name === name && c.screen);
}

function matchCommands(list, query) {
  const q = query.toLowerCase();
  const rank = c => {
    const name = c.name.toLowerCase();
    if (name.startsWith(q)) return 0;
    if (name.split(':').some(part => part.startsWith(q))) return 1;
    if (name.includes(q)) return 2;
    return q.length >= MIN_DESCRIPTION_QUERY && (c.description || '').toLowerCase().includes(q) ? 3 : -1;
  };
  return list.map(c => [rank(c), c]).filter(([r]) => r >= 0).sort((a, b) => a[0] - b[0]).map(([, c]) => c);
}

// suggest follows the caret: it opens, refreshes or closes the list for the word the caret is in now.
function suggest(input) {
  const now = input.matches(SUGGEST_IN) ? askedIn(input) : null;
  const place = now && placeOf(input, now.sign);
  if (!place) {
    dismissed = '';
    closeSuggest();
    return;
  }
  now.key = `${place} ${input.id} ${now.sign}${now.start}`;
  if (now.key === dismissed) return;
  if (asked?.key === now.key && asked.query === now.query) return;
  const sameWord = asked?.key === now.key;
  asked = now;
  const no = ++askNo;
  clearTimeout(filesTimer);
  const show = list => {
    if (no !== askNo) return;
    hits = list;
    hitAt = 0;
    drawSuggest();
  };
  if (now.sign === '/') {
    commandsOf(place).then(list => show(matchCommands(list, now.query))).catch(() => show([]));
    return;
  }
  // Until the answer is here, only what still fits stays, so Enter never fills in a file you typed past.
  if (sameWord) {
    hits = hits.filter(f => f.toLowerCase().includes(now.query.toLowerCase()));
    hitAt = 0;
    drawSuggest();
  }
  filesTimer = setTimeout(() => {
    api('GET', `/api/files?${place}&q=${encodeURIComponent(now.query)}`).then(show).catch(() => show([]));
  }, sameWord ? FILES_WAIT_MS : 0);
}

const suggesting = () => suggestBox.matches(':popover-open');

function closeSuggest() {
  askNo++;
  clearTimeout(filesTimer);
  if (asked) {
    for (const a of ['aria-controls', 'aria-activedescendant']) asked.input.removeAttribute(a);
  }
  asked = null;
  hits = [];
  if (suggesting()) suggestBox.hidePopover();
}

function commandHtml(c) {
  return `<b>/${esc(c.name)}</b>${c.hint ? `<i>${esc(c.hint)}</i>` : ''}<span>${esc(c.description)}</span><small>${esc(c.source)}</small>`;
}

function fileHtml(path) {
  const folder = path.endsWith('/');
  const at = path.lastIndexOf('/', path.length - (folder ? 2 : 1)) + 1;
  return `<b>${esc(path.slice(at))}</b><span>${esc(path.slice(0, at))}</span>${folder ? '<small>Folder</small>' : ''}`;
}

function drawSuggest() {
  // A live update can redraw the answer panel, and the box with it; the new one has the same text and caret.
  const input = asked && document.getElementById(asked.input.id);
  if (!input || document.activeElement !== input || !hits.length) {
    if (suggesting()) suggestBox.hidePopover();
    return;
  }
  asked.input = input;
  const html = asked.sign === '/' ? commandHtml : fileHtml;
  suggestList.setAttribute('aria-label', asked.sign === '/' ? 'Commands' : 'Files');
  suggestList.innerHTML = hits.map((h, i) => `<li role="option" id="suggest-${i}" data-hit="${i}">${html(h)}</li>`).join('');
  if (!suggesting()) {
    // The page behind an open dialog takes no clicks, so the list moves into the dialog with its box.
    (input.closest('dialog') || document.body).append(suggestBox);
    suggestBox.showPopover();
  }
  placeSuggest(input);
  markSuggest();
}

// placeSuggest hangs the list on the box it belongs to, on the side with more room: above it at the foot of a session.
function placeSuggest(input) {
  const r = (input.closest('.composer') || input).getBoundingClientRect();
  const above = r.top > innerHeight - r.bottom;
  const room = (above ? r.top : innerHeight - r.bottom) - 2 * SUGGEST_GAP;
  Object.assign(suggestBox.style, {
    left: `${r.left}px`, width: `${r.width}px`, maxHeight: `${room}px`,
    top: above ? 'auto' : `${r.bottom + SUGGEST_GAP}px`,
    bottom: above ? `${innerHeight - r.top + SUGGEST_GAP}px` : 'auto',
  });
}

function markSuggest() {
  suggestList.querySelectorAll('[data-hit]').forEach((li, i) => li.setAttribute('aria-selected', String(i === hitAt)));
  asked.input.setAttribute('aria-controls', 'suggest-list');
  asked.input.setAttribute('aria-activedescendant', `suggest-${hitAt}`);
  $(`#suggest-${hitAt}`).scrollIntoView({ block: 'nearest' });
}

// fillIn writes the picked name over the word being typed. A folder stays open, to go on into it.
function fillIn(i) {
  const { sign, start } = asked;
  const input = document.getElementById(asked.input.id);
  const hit = hits[i];
  const folder = sign === '@' && hit.endsWith('/');
  const name = sign === '/' ? hit.name : /\s/.test(hit) ? `"${hit}${folder ? '' : '"'}` : hit;
  const caret = input.selectionStart;
  const end = caret + input.value.slice(caret).match(/^\S*/)[0].length;
  input.setRangeText(`${sign}${name}${folder ? '' : ' '}`, start, end, 'end');
  input.focus();
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

document.addEventListener('input', e => {
  if (e.target.matches('textarea')) suggest(e.target);
});

// The caret moved without typing: the list belongs to the word it left.
document.addEventListener('selectionchange', () => {
  if (suggesting() && document.activeElement.matches('textarea')) suggest(document.activeElement);
});

// The open list takes its keys before the box sends on Enter, and before Esc leaves the box or the dialog.
document.addEventListener('keydown', e => {
  if (!suggesting() || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.target !== document.getElementById(asked.input.id)) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    hitAt = (hitAt + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length;
    markSuggest();
  } else if (e.key === 'Enter' || e.key === 'Tab') {
    fillIn(hitAt);
  } else if (e.key === 'Escape') {
    dismissed = asked.key;
    closeSuggest();
  } else {
    return;
  }
  e.preventDefault();
  e.stopPropagation();
}, true);

// Pressing on the list keeps the caret in the box.
suggestBox.addEventListener('mousedown', e => e.preventDefault());
suggestList.addEventListener('click', e => {
  const li = e.target.closest('[data-hit]');
  if (li) fillIn(Number(li.dataset.hit));
});

// Leaving the box closes the list, but not when the box was only redrawn and took the focus back.
document.addEventListener('focusout', () => {
  if (asked) setTimeout(() => { if (asked && document.activeElement?.id !== asked.input.id) closeSuggest(); });
});
addEventListener('resize', () => { if (suggesting()) placeSuggest(document.getElementById(asked.input.id)); });
