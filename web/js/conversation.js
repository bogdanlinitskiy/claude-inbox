'use strict';

// The Conversation tab: what was said and done in a session, read from Claude Code's own transcript
// (internal/transcript, ReadThread). It follows a live session by asking again every THREAD_POLL_MS; the server
// answers with nothing while the transcript has not changed.

const THREAD_POLL_MS = 2000;
// Closer to the end than this, the view stays at the end as the conversation grows.
const NEAR_END_PX = 80;

// The conversation on screen: its Claude id, the version and entries last read, and whether a read is on its way.
let thread = null;
// The tool runs opened by hand, by the id of their first call, so a redraw keeps them open.
const openRuns = new Set();

function mountThread(id) {
  $('#pane').innerHTML = '<div class="thread" tabindex="0"></div>';
  thread = { id, version: '', entries: null, cut: false, error: '', reading: false };
  drawThread();
  readThread();
}

// followThread runs on every change of the open session: its state is part of the view, and a session gets its
// Claude id only with its first event, and a new one with /clear.
function followThread(id) {
  if (thread?.id !== id) {
    mountThread(id);
    return;
  }
  drawThread();
  readThread();
}

async function readThread() {
  const t = thread;
  if (!t?.id || t.reading) return;
  t.reading = true;
  try {
    const got = await api('GET', `/api/conversation/${encodeURIComponent(t.id)}/messages?have=${encodeURIComponent(t.version)}`);
    if (!got) return;
    Object.assign(t, { version: got.version, entries: got.entries, cut: got.cut, error: '' });
  } catch (err) {
    // A session that has not said anything yet has no transcript.
    if (err.status === 404) t.entries ??= [];
    else if (!t.entries) t.error = errorText(err);
  } finally {
    t.reading = false;
  }
  if (t === thread) drawThread();
}

setInterval(() => {
  if (!document.hidden && sessions.has(selectedId) && $('.thread')) readThread();
}, THREAD_POLL_MS);

// drawThread replaces only the parts that differ, so a selection, a scrolled output and an opened run stay put.
function drawThread() {
  const box = $('.thread');
  if (!box || !thread) return;
  const atEnd = !box.dataset.drawn || box.scrollHeight - box.scrollTop - box.clientHeight < NEAR_END_PX;
  const parts = threadParts(sessions.get(selectedId));
  thread.parts ??= [];
  parts.forEach((html, i) => {
    if (thread.parts[i] === html) return;
    const el = document.createElement('template');
    el.innerHTML = html;
    // Not in the markup, so opening a run by hand does not count as a change of it.
    const run = $('.ran', el.content);
    if (run) run.open = openRuns.has(run.dataset.run);
    if (box.children[i]) box.children[i].replaceWith(el.content); else box.append(el.content);
  });
  while (box.children.length > parts.length) box.lastElementChild.remove();
  thread.parts = parts;
  if (thread.entries?.length && box.clientHeight) box.dataset.drawn = 'true';
  if (atEnd) box.scrollTop = box.scrollHeight;
}

// threadParts are the pieces of the view, each one element: the entries, a run of tool calls as one, and what the
// session does now.
function threadParts(s) {
  const { entries, cut, error } = thread;
  const note = text => `<p class="said-note">${esc(text)}</p>`;
  if (error) return [note(error)];
  if (!entries && thread.id) return [note('Loading the conversation…')];
  // A past conversation has no message box to quote into. Only the last reply's buttons take a turn in the tab order.
  const lastReply = entries?.findLastIndex(e => e.kind === 'claude');
  const parts = cut ? [note('The start of this conversation is left out.')] : [];
  let run = [];
  const flush = () => {
    if (run.length) parts.push(runHtml(run));
    run = [];
  };
  (entries || []).forEach((e, i) => {
    if (e.kind === 'tool') {
      // A call without a result is what the session does or asks for now, which the end of the view says.
      if (e.done || !s) run.push(e);
      return;
    }
    // The request under the conversation already says why the session stopped.
    if (e.kind === 'error' && s?.state.failed && !s.state.reviewed && i === entries.length - 1) return;
    flush();
    if (e.kind === 'user') parts.push(`<div class="said-user"><span class="sr">You: </span>${esc(e.text)}</div>`);
    else if (e.kind === 'claude') parts.push(`<div class="prose"><span class="sr">Claude: </span>${markdown(e.text, !s ? null : i === lastReply ? '' : ' tabindex="-1"')}</div>`);
    else if (e.kind === 'error') parts.push(`<p class="said-error">${esc(e.text)}</p>`);
    else parts.push(note(e.text));
  });
  flush();
  if (s?.state.kind === 'working' && !s.state.stalled) parts.push(nowHtml(s));
  else if (!parts.length) parts.push(note(deciding(s || { state: {} }) ? 'The conversation starts once you answer.' : 'Nothing has been said yet.'));
  return parts;
}

// nowHtml is what the session does now: a command with a description says that, and opens to the command itself.
function nowHtml(s) {
  const { command, activity, description } = s.state;
  if (command && description) {
    return `<details class="ran running"><summary>${icon('working', 'spin')}<span>Running: ${esc(description)}</span>${icon('chevron', 'turn')}</summary><div class="calls"><div class="call"><b>Command</b><pre>${esc(command)}</pre></div></div></details>`;
  }
  return `<p class="now">${icon('working', 'spin')}<span>${command ? `Running <code>${esc(command)}</code>` : esc(activity || 'Working')}</span></p>`;
}

// What a tool did, in words: [one call, how several are counted].
const TOOL_WORDS = {
  Bash: ['Ran', n => `ran ${n} commands`],
  Read: ['Read', n => `read ${n} files`],
  Edit: ['Edited', n => `edited files ${n} times`],
  Write: ['Wrote', n => `wrote ${n} files`],
  Grep: ['Searched for', n => `searched ${n} times`],
  Glob: ['Looked for', n => `looked for files ${n} times`],
  WebFetch: ['Opened', n => `opened ${n} pages`],
  WebSearch: ['Searched the web for', n => `searched the web ${n} times`],
  Task: ['Started an agent:', n => `started ${n} agents`],
  Agent: ['Started an agent:', n => `started ${n} agents`],
  AskUserQuestion: ['Asked you a question', n => `asked you ${n} questions`],
};
const FILE_TOOLS = ['Read', 'Edit', 'Write'];
const wordsOf = name => TOOL_WORDS[name] || [`Used ${name}`, n => `used ${name} ${n} times`];

function callTitle(e) {
  const [verb] = wordsOf(e.name);
  const detail = FILE_TOOLS.includes(e.name) ? e.detail?.split('/').at(-1) : e.detail?.split('\n')[0];
  return `${esc(verb)}${detail ? ` <code>${esc(detail)}</code>` : ''}`;
}

// runHtml is a row of tool calls between two messages: one line that opens to every call with its output.
function runHtml(run) {
  const counts = new Map();
  for (const e of run) counts.set(e.name, [...(counts.get(e.name) || []), e]);
  const said = [...counts].map(([name, list]) => (list.length > 1 ? esc(wordsOf(name)[1](list.length)) : callTitle(list[0])));
  const title = said.map((t, i) => (i ? t.charAt(0).toLowerCase() + t.slice(1) : t.charAt(0).toUpperCase() + t.slice(1))).join(', ');
  const failed = run.filter(e => e.failed).length;
  const calls = run.map(e => `<div class="call${e.failed ? ' failed' : ''}"><b>${esc(wordsOf(e.name)[0].replace(/:$/, ''))}</b>${e.detail ? `<pre>${esc(e.detail)}</pre>` : ''}${e.output ? `<pre>${esc(e.output)}</pre>` : ''}</div>`).join('');
  return `<details class="ran" data-run="${esc(run[0].id)}"><summary>${icon('prompt')}<span>${title}</span>${failed ? `<span class="bad">${failed} failed</span>` : ''}${icon('chevron', 'turn')}</summary><div class="calls">${calls}</div></details>`;
}

// toggle does not bubble, hence the capture.
$('#pane').addEventListener('toggle', e => {
  const id = e.target.dataset?.run;
  if (id === undefined) return;
  if (e.target.open) openRuns.add(id); else openRuns.delete(id);
}, true);
