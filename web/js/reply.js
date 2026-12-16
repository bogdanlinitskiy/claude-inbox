'use strict';

// renderReply redraws the answer panel only when it changed: every update of any session renders, and a redraw
// would move the caret of the reply being typed. A redraw that keeps the text keeps the caret too.
function renderReply(s) {
  const html = replyHtml(s);
  const key = `${s.id}\n${html}`;
  if (key === replyKey) return;
  replyKey = key;
  const reply = $('#reply');
  const old = $('#reply-input', reply);
  const hadFocus = document.activeElement === old;
  const caret = old && { value: old.value, start: old.selectionStart, end: old.selectionEnd, scroll: old.scrollTop };
  reply.innerHTML = html;
  fitBar();
  const input = $('#reply-input', reply);
  if (!input) return;
  input.value = drafts.get(s.id) || '';
  if (!hadFocus) return;
  input.focus();
  if (caret.value === input.value) {
    input.setSelectionRange(caret.start, caret.end);
    input.scrollTop = caret.scroll;
  }
}

// deciding: the session waits on a choice. The actions would only type into it, so they step aside until then.
const deciding = s => ['trust', 'question', 'permission'].includes(s.state.kind);

// composer is the one object at the foot of the panel: what you type, the actions that type for you, and the
// controls that send it. They belong together because they all put text into the same session. A state with
// nothing to type in gets the actions alone, in the same place, without the box that would promise a field.
function composer(s, field = '', controls = '') {
  const bar = deciding(s) ? '' : actionBarHtml(s);
  if (!bar && !field) return '';
  const send = controls ? `<div class="composer-send">${controls}</div>` : '';
  return `<div class="composer${field ? '' : ' bare'}">${field}<div class="composer-foot">${bar}${send}</div></div>`;
}

// A free-text answer to a question goes into a one-line field on Claude's screen, so it cannot take line breaks.
// Interrupt comes before Send in the markup as it does on screen, so reading order and tab order agree.
function sendForm(s, placeholder, withInterrupt, multiline = true) {
  // A screenshot's path goes on a line of its own, which a one-line answer field cannot take.
  const shot = multiline && pageConfig.screenshots;
  const field = `${shot ? shotHtml(s) : ''}<label class="sr" for="reply-input">Reply to this session</label>
    <textarea id="reply-input" rows="1" ${multiline ? '' : 'data-single-line'} placeholder="${esc(placeholder)}"></textarea>`;
  const controls = `${shot ? `<button class="btn" type="button" data-act="screenshot" title="Attach the newest screenshot" aria-keyshortcuts="Alt+${SCREENSHOT_KEY.toUpperCase()}">Screenshot<kbd class="act-key" aria-hidden="true">Alt ${SCREENSHOT_KEY.toUpperCase()}</kbd></button>` : ''}${withInterrupt ? '<button class="btn" type="button" data-act="interrupt">Interrupt</button>' : ''}<button class="btn primary" type="submit">Send</button>`;
  return `<form class="send" id="send-form" autocomplete="off">${composer(s, field, controls)}</form>`;
}

function deliveryHtml(s) {
  if (s.delivery === 'pending') return '<div class="delivery">Sending… waiting for Claude to react.</div>';
  if (locked(s) && s.delivery !== 'failed') return '<div class="delivery">Nothing to answer on the screen: the answer most likely reached Claude already. The buttons come back when it asks again.</div>';
  if (s.delivery === 'failed') return '<div class="delivery failed">Not sent. Claude did not react; check the terminal.</div>';
  return '';
}

// The ask header reads as a sentence: who is asking, then the tool as a quiet mono tag, then how long it
// has been waiting — the first thing you want when you come back to the screen. askOf is the session the
// panel is being built for; replyHtml and viewOnlyHtml set it, so every ask() gets the elapsed label
// without threading it through a dozen call sites.
let askOf = null;

function ask(kindClass, label, body) {
  const [who, ...rest] = String(label).split(' · ');
  const tag = rest.join(' · ');
  const ago = askOf ? `<span class="ago">${esc(sinceWord(askOf))} ${since(askOf.state.changedAt)}</span>` : '';
  const tool = tag ? `<span class="tool">${esc(tag)}</span>` : '';
  return `<div class="ask ${kindClass}"><div class="ask-head"><span class="who">${esc(who)}</span>${tool}${ago}</div>${body}</div>`;
}

// locked: an answer to this state is on its way, or found nothing left to answer; a second click would land in
// Claude's prompt as text.
function locked(s) {
  return s.delivery === 'pending' || nothingOnScreen.get(s.id) === s.state.seq;
}

const off = s => (locked(s) ? ' disabled' : '');

function optionButtons(s, options) {
  return `<div class="opts">${options.map((o, i) => optHtml(s, `data-opt="${i}"`, o.label, { n: i + 1, note: o.description })).join('')}</div>`;
}

function optHtml(s, attr, label, { n = 0, note = '', cls = '', title = '' } = {}) {
  return `<button type="button" class="opt${cls ? ` ${cls}` : ''}" ${attr}${title ? ` title="${esc(title)}"` : ''}${off(s)}>${n ? `<kbd>${n}</kbd>` : ''}<span>${esc(label)}</span>${note ? `<span class="note">${esc(note)}</span>` : ''}</button>`;
}

const upperFirst = t => t.charAt(0).toUpperCase() + t.slice(1);

// choiceWords says an entry of Claude Code's permission menu as a button does: "Yes" is Allow once, "Yes, and
// always allow access to /tmp from this project" is Always allow access to /tmp, with where it holds as the note.
// An entry it does not know stays as Claude Code wrote it.
function choiceWords(raw) {
  const [said, ...rest] = raw.split(' \u00b7 ');
  const notes = rest.length ? [upperFirst(rest.join(' \u00b7 '))] : [];
  if (said === 'Yes') return { label: 'Allow once', note: notes[0] };
  if (said === 'No') return { label: 'Deny', note: notes[0] };
  let label = said.replace(/^Yes, (and )?/, '');
  if (label === said) return { label, note: notes[0] };
  const where = label.match(/ (?:from|in|for) (this (?:project|session))$/);
  if (where) {
    label = label.slice(0, where.index);
    notes.unshift(`In ${where[1]}`);
  }
  return { label: /^(always|allow|don)/.test(label) ? upperFirst(label) : `Allow and ${label}`, note: notes.join('. ') };
}

// permissionOptions are the entries of the menu on the screen. Until they were read there are Allow and Deny.
function permissionOptions(s) {
  const choices = s.state.choices || [];
  if (!choices.length) {
    return `<div class="opts">${optHtml(s, 'data-allow="true"', 'Allow once', { cls: 'yes' })}${optHtml(s, 'data-allow="false"', 'Deny', { cls: 'no' })}</div>`;
  }
  return `<div class="opts read">${choices.map((c, i) => {
    const { label, note } = choiceWords(c.label);
    const cls = /^No(,|$)/.test(c.label) ? 'no' : i === 0 ? 'yes' : '';
    return optHtml(s, `data-opt="${i}"`, label, { n: i + 1, note, cls, title: c.label });
  }).join('')}</div>`;
}

const WARN_ICON = '<svg width="17" height="17" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 2.2 16.4 15H1.6L9 2.2Z"/><path d="M9 7v3.6M9 12.8v.1"/></svg>';

// warningHtml is what Claude Code itself warns about, in its words. On the trust screen the items are the
// permissions the folder gives; next to a command they are sentences.
function warningHtml(st) {
  const w = st.warning;
  if (!w) return '';
  const trust = st.kind === 'trust';
  const items = (w.items || []).map(i => `<li>${trust ? `<code>${esc(i)}</code>` : esc(i)}</li>`).join('');
  return `<div class="heads-up">${WARN_ICON}<div><strong>${esc(w.text)}</strong>${trust ? '<span>These apply without asking you.</span>' : ''}${items ? `<ul>${items}</ul>` : ''}</div></div>`;
}

// reviewButton takes a finished turn out of Needs you without sending Claude anything.
const reviewButton = s => (needs(s) && s.state.kind === 'done'
  ? '<button type="button" class="btn" data-act="review" title="Move it to Done without answering">Mark as done</button>' : '');

// failedHtml says why a turn stopped, until you mark it as done.
function failedHtml(s) {
  const st = s.state;
  if (!st.failed || st.reviewed) return '';
  return ask('k-done failed', 'Stopped with an error', `<p class="ask-text">${esc(st.lastMessage || '(no message)')}</p><div class="ask-acts">${reviewButton(s)}</div>`);
}

// viewOnlyHtml shows what a session outside tmux waits on; the app cannot type into it.
function viewOnlyHtml(s) {
  askOf = s;
  const st = s.state;
  const note = '<p class="ask-note">This session does not run in tmux, so the app cannot type into it. Answer it where it runs.</p>';
  switch (st.kind) {
    case 'question': {
      const q = st.questions[0];
      const options = `<ol class="opt-list">${q.options.map(o => `<li>${esc(o.label)}${o.description ? `<span class="note">${esc(o.description)}</span>` : ''}</li>`).join('')}</ol>`;
      return ask('k-question', q.header ? `Claude is asking · ${q.header}` : 'Claude is asking', `<p class="ask-text">${esc(q.question)}</p>${options}${note}`);
    }
    case 'permission': {
      const p = st.permission || {};
      return ask('k-permission', `Permission needed · ${p.tool || ''}`, `${p.description ? `<p class="ask-text">${esc(p.description)}</p>` : ''}<pre class="cmd">${esc(p.detail)}</pre>${note}`);
    }
    case 'unknown':
      return ask('k-unknown', 'Check the session', `<p class="ask-text">The session waits on something the app does not recognize.</p>${note}`);
    case 'done':
      return ask(`k-done${st.failed ? ' failed' : ''}`, st.failed ? 'Stopped with an error' : 'Finished', `<p class="ask-text">${esc(st.lastMessage || '(no message)')}</p>${note}<div class="ask-acts">${reviewButton(s)}</div>`);
    default:
      return note;
  }
}

function replyHtml(s) {
  askOf = s;
  if (!s.inTmux) return viewOnlyHtml(s) + composer(s);
  const st = s.state;
  const delivery = deliveryHtml(s);
  switch (st.kind) {
    case 'question': {
      const q = st.questions[0];
      if (!st.canAnswer) {
        return ask('k-unknown', 'Answer in the terminal', `<p class="ask-text">This question has several parts or allows several answers. Answer it in the Terminal tab.</p>`) + delivery + composer(s);
      }
      if (st.fromScreen) {
        return ask('k-question', 'Claude Code is asking · read from the screen', `<p class="ask-text">${esc(q.question)}</p>${optionButtons(s, q.options)}
          <p class="ask-note">No hook reported this; the app read it from the terminal. Pick an entry, or answer in the Terminal tab.</p>`) + delivery + composer(s);
      }
      return ask('k-question', q.header ? `Claude is asking · ${q.header}` : 'Claude is asking', `<p class="ask-text">${esc(q.question)}</p>${optionButtons(s, q.options)}`)
        + delivery + sendForm(s, 'Or type your own answer…', false, false);
    }
    case 'permission': {
      const p = st.permission || {};
      return ask('k-permission', `Permission needed · ${p.tool || ''}`,
        `${p.description ? `<p class="ask-text">${esc(p.description)}</p>` : ''}<pre class="cmd">${esc(p.detail)}</pre>${warningHtml(st)}${permissionOptions(s)}`)
        + delivery + sendForm(s, 'Or deny and tell it what to do instead…', false);
    }
    case 'trust':
      return ask('k-trust', 'Trust this folder?',
        `<p class="ask-text">Claude Code has not worked in ${esc(s.dir)} before. If you trust it, Claude can read, edit and run files there.</p>
         ${warningHtml(st)}<div class="opts">${optHtml(s, 'data-trust="true"', 'Trust this folder', { cls: 'yes' })}${optHtml(s, 'data-trust="false"', "Don't trust", { cls: 'no', note: 'Claude exits' })}</div>`) + delivery + composer(s);
    case 'unknown':
      return ask('k-unknown', 'Check the terminal', '<p class="ask-text">The session waits on something the app does not recognize. Answer it in the Terminal tab.</p>') + composer(s);
    case 'working':
      if (st.stalled) {
        return ask('k-unknown', 'No activity', `<p class="ask-text">${esc(STALLED_TEXT)}</p>`)
          + delivery + sendForm(s, 'Message this session. It reads it after the current step.', true);
      }
      return delivery + sendForm(s, 'Message this session. It reads it after the current step.', true);
    case 'done':
      return failedHtml(s) + pointsHtml(s) + delivery + sendForm(s, 'Ask for something else…', false);
    case 'idle':
      return delivery + sendForm(s, 'Type a prompt…', false);
    default:
      return composer(s);
  }
}

// One send per session at a time, so a second Enter or click before the first returns does not send it twice.
async function sendOnce(s, send) {
  if (sending.has(s.id)) return;
  sending.add(s.id);
  try {
    await send();
  } finally {
    sending.delete(s.id);
  }
}

function sent(s, info) {
  drafts.delete(s.id);
  shots.delete(s.id);
  pointAnswers.delete(pointsKey(s));
  if (s.id === selectedId) replyKey = '';
  apply({ session: info, live: false });
}

function sendAnswer(s, body) {
  return sendOnce(s, async () => {
    try {
      sent(s, await api('POST', `/api/session/${encodeURIComponent(s.id)}/answer`, { seq: s.state.seq, ...body }));
    } catch (err) {
      if (err.code === NOTHING_ON_SCREEN) {
        nothingOnScreen.set(s.id, s.state.seq);
        if (s.id === selectedId) renderDetail();
      } else {
        toast('Answer not sent', errorText(err));
      }
      refresh(s.id);
    }
  });
}

function sendMessage(s, text) {
  return sendOnce(s, async () => {
    try {
      sent(s, await api('POST', `/api/session/${encodeURIComponent(s.id)}/message`, { text }));
    } catch (err) {
      toast('Message not sent', errorText(err));
    }
  });
}

async function refresh(id) {
  try {
    apply({ session: await api('GET', `/api/session/${encodeURIComponent(id)}`), live: false });
  } catch (err) {
    if (err.status === 404) apply({ session: { id }, removed: true });
  }
}

function submitText(s, text) {
  if (!text.trim()) return;
  if (s.state.kind === 'question' || s.state.kind === 'permission') {
    sendAnswer(s, { text });
  } else {
    sendMessage(s, text);
  }
}

function pickOption(s, i) {
  const st = s.state;
  const offered = st.kind === 'permission' ? st.choices : st.kind === 'question' && st.canAnswer ? st.questions[0].options : null;
  if (!s.inTmux || !offered?.[i]) return;
  sendAnswer(s, { option: i });
}

// Answer by points: one row per numbered question of a finished turn (internal/state, Points).

const pointsKey = s => `${s.id}:${s.state.seq}`;

function pointAnswer(s, n) {
  return pointAnswers.get(pointsKey(s))?.get(n) || { v: '', note: '' };
}

// pointsReply writes the answers the way they are typed by hand: "2 = no: keep it", one point a line. A point with
// neither an answer nor a note is left out.
function pointsReply(s) {
  return (s.state.points || []).map(p => {
    const a = pointAnswer(s, p.n);
    const said = [a.v, a.note.trim()].filter(Boolean).join(': ');
    return said ? `${p.n} = ${said}` : '';
  }).filter(Boolean).join('\n');
}

function pointsHtml(s) {
  const points = s.state.points || [];
  if (!points.length || !s.inTmux || s.state.reviewed || s.state.failed) return '';
  const rows = points.map(p => {
    const a = pointAnswer(s, p.n);
    const seg = POINT_ANSWERS.map(v => `<button type="button" data-point="${p.n}" data-answer="${v}" aria-pressed="${a.v === v}">${v[0].toUpperCase()}${v.slice(1)}</button>`).join('');
    return `<div class="pt"><span class="pt-n">${p.n}</span><span class="pt-q">${esc(p.text)}</span>
      <span class="pt-seg" role="group" aria-label="Answer to ${p.n}">${seg}</span>
      <input class="pt-note" data-point-note="${p.n}" value="${esc(a.note)}" placeholder="Note" aria-label="Note to ${p.n}" autocomplete="off"></div>`;
  }).join('');
  const text = pointsReply(s);
  return ask('k-points', `Answer by points · ${points.length} questions`, `<div class="points">${rows}</div>
    <div class="points-foot"><pre class="points-preview" id="points-preview">${esc(text || 'Answer a point; the reply is written here.')}</pre>
    ${reviewButton(s)}<button type="button" class="btn primary" data-act="send-points"${text ? '' : ' disabled'}>Send answers</button></div>`);
}

function setPointAnswer(s, n, change) {
  const key = pointsKey(s);
  if (!pointAnswers.has(key)) pointAnswers.set(key, new Map());
  pointAnswers.get(key).set(n, { ...pointAnswer(s, n), ...change });
}

// A note is typed into the open panel, so it is not redrawn: only the preview follows, and the panel's cache key
// is brought in step with what it now shows, so the next redraw does not drop the caret.
function typePointNote(s, n, note) {
  setPointAnswer(s, n, { note });
  const text = pointsReply(s);
  $('#points-preview').textContent = text || 'Answer a point; the reply is written here.';
  $('[data-act="send-points"]').disabled = !text;
  replyKey = `${s.id}\n${replyHtml(s)}`;
}

function pickPointAnswer(s, n, v) {
  setPointAnswer(s, n, { v: pointAnswer(s, n).v === v ? '' : v });
  replyKey = '';
  renderReply(s);
}

function sendPoints(s) {
  const text = pointsReply(s);
  if (text) sendMessage(s, text);
}

// shotHtml shows the newest screenshot attached to the next message, which carries it as its path.
function shotHtml(s) {
  const shot = shots.get(s.id);
  if (!shot) return '';
  return `<div class="shot"><img src="/api/screenshots/${encodeURIComponent(shot.name)}" alt="">
    <span class="shot-meta"><b>Screenshot · taken ${since(shot.takenAt)} ago</b><code>${esc(shot.name)}</code></span>
    <button type="button" class="btn small" data-act="unshot" aria-label="Remove the screenshot">×</button></div>`;
}

// attachShot attaches the newest screenshot to the selected session's next message; false when there is nowhere
// to attach it, so the key goes on to whatever else wants it.
function attachShot() {
  const s = sessions.get(selectedId);
  if (!s || !pageConfig.screenshots || !$('[data-act="screenshot"]')) return false;
  api('GET', '/api/screenshots/latest').then(shot => {
    shots.set(s.id, shot);
    if (selectedId !== s.id) return;
    replyKey = '';
    renderReply(s);
    $('#reply-input')?.focus();
  }, err => toast('No screenshot attached', errorText(err)));
  return true;
}

function dropShot(s) {
  shots.delete(s.id);
  replyKey = '';
  renderReply(s);
}

// withShot puts the attached screenshot's path after the text, so the session opens the file itself.
function withShot(s, text) {
  const shot = shots.get(s.id);
  if (!shot) return text;
  return text.trim() ? `${text.trimEnd()}\n\nScreenshot: ${shot.path}` : `Screenshot: ${shot.path}`;
}
