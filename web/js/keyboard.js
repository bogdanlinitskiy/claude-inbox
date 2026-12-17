'use strict';

// Search and full screen work from anywhere, the terminal included, so they take their keys before it does.
document.addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || overlay.open || commitDialog.open) return;
  if (e.code === 'KeyK' && !e.shiftKey && !soloLink()) {
    if (quick.open) quick.close(); else openQuick();
  } else if (e.code === 'KeyF' && e.shiftKey && sessions.get(selectedId)?.inTmux && !quick.open) {
    act(sessions.get(selectedId), isFull() ? 'leave-full' : 'full');
  } else {
    return;
  }
  e.preventDefault();
  e.stopPropagation();
}, true);

// Alt+letter acts from anywhere, the reply box and the terminal included, so it listens in the capture phase and
// stops the key before the terminal sends it to Claude. By code, not key, so it works on other keyboard layouts.
document.addEventListener('keydown', e => {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || commitDialog.open || quick.open || !/^Key[A-Z]$/.test(e.code)) return;
  const key = e.code.slice(3).toLowerCase();
  // In the New session dialog only the screenshot key acts, on the first message.
  if (overlay.open && key !== SCREENSHOT_KEY) return;
  if (!(key === SCREENSHOT_KEY ? attachShot() : actByKey(key))) return;
  e.preventDefault();
  e.stopPropagation();
}, true);

document.addEventListener('keydown', e => {
  if (overlay.open || commitDialog.open || quick.open) return;  // a dialog handles its own Esc.
  const tag = e.target.tagName;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
    if (e.key === 'Escape' && e.target.id === 'reply-input') e.target.blur();
    if (e.key === 'Escape' && e.target.id === 'h-search') openHistory(false);
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  // The arrows move through the list, which a single session does not show.
  const flat = soloLink() ? [] : listed();
  const idx = flat.findIndex(s => s.id === selectedId);
  if (e.key === 'ArrowDown' || e.key === 'j') {
    e.preventDefault();
    const n = flat[Math.min(flat.length - 1, idx + 1)];
    if (n) select(n.id, false);
  } else if (e.key === 'ArrowUp' || e.key === 'k') {
    e.preventDefault();
    const p = flat[Math.max(0, idx - 1)];
    if (p) select(p.id, false);
  } else if (e.key === 'Enter' && !e.target.closest('button')) {
    const input = $('#reply-input');
    if (input) { e.preventDefault(); input.focus(); }
  } else if (e.key === '.' && pageConfig.secondaryActions.length && sessions.has(selectedId)) {
    e.preventDefault();
    openMenu(SECONDARY, $('#open-session-menu'));
  } else if (e.key === 't' && sessions.get(selectedId)?.ticket) {
    // The ticket chip is not focusable, so this is how the keyboard narrows the rail to one ticket.
    e.preventDefault();
    setTicketFilter(ticketFilter ? null : sessions.get(selectedId).ticket);
  } else if (e.key === '/') {
    e.preventDefault();
    if (showHistory) $('#h-search').focus(); else if (!soloLink()) openQuick();
  } else if (/^[1-9]$/.test(e.key)) {
    // A digit only moves to the option; Enter on it picks it, so a stray key never answers.
    const opt = document.querySelector(`#reply .opt[data-opt="${Number(e.key) - 1}"]`);
    if (opt) opt.focus();
  }
});
