'use strict';

// Full screen: the open session's terminal over the whole page (css/responsive.css), and over the whole monitor on
// request. Esc is Claude's key in the terminal, so it is not a way out: the Exit button and Ctrl+Shift+F are.

const root = document.documentElement;
const isFull = () => root.classList.contains('full');
let fullMargin = readSetting('fullMargin', false);

function enterFull() {
  root.classList.add('full');
  root.classList.toggle('margin', fullMargin);
  renderDetail();
  term?.xterm.focus();
}

// leaveFull does not draw: renderDetail calls it when the session on screen has no terminal.
function leaveFull() {
  if (!isFull()) return;
  root.classList.remove('full');
  if (document.fullscreenElement) document.exitFullscreen();
}

function toggleMargin() {
  fullMargin = !fullMargin;
  writeSetting('fullMargin', fullMargin);
  root.classList.toggle('margin', fullMargin);
  renderDetail();
}

async function fillMonitor() {
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else {
      await root.requestFullscreen();
      // Where the browser has it, Esc then goes to Claude here too, and only holding it leaves.
      await navigator.keyboard?.lock?.(['Escape']);
    }
  } catch (err) {
    toast('Could not fill the monitor', err.message);
  }
  term?.xterm.focus();
}
document.addEventListener('fullscreenchange', () => { if (isFull()) renderDetail(); });

function fullHeadHtml(s) {
  const button = (act, label, cls = 'quiet', pressed) => `<button type="button" class="btn ${cls}" data-act="${act}"${pressed === undefined ? '' : ` aria-pressed="${pressed}"`}>${label}</button>`;
  return `<h2>${esc(s.title || short(s.repo) || 'unknown folder')}</h2>${stateHtml(stateOf(s))}
    <div class="d-tools">${button('full-margin', 'Leave a margin', 'quiet wide', fullMargin)}${
      document.fullscreenEnabled ? button('fill-monitor', 'Fill the monitor', 'quiet wide', !!document.fullscreenElement) : ''}${
      button('leave-full', `${icon('exit')}Exit`, '')}</div>`;
}
