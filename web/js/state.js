'use strict';

const SEC = 1000;
const CLOSE_ARM_MS = 4000;
const TOAST_MS = 6500;
// A run action's output stays up long enough to read.
const RUN_TOAST_MS = 15000;
const RUN_TOAST_LINES = 8;
// The bar shows the primary actions you use most, this many, and the rest behind "+N more". The menu lists this many
// matches at most, which keeps a config with thousands of actions cheap to draw.
const SHOWN_CHIPS = 5;
const MAX_MENU_ROWS = 200;
const PRIMARY = 'primary';
const SECONDARY = 'secondary';
// The answer found nothing to answer on the screen (internal/server, codeNothingOnScreen).
const NOTHING_ON_SCREEN = 'NOTHING_ON_SCREEN';
const MAX_TOASTS = 3;
// Alt+this attaches the newest screenshot; no action may take it (internal/action, ScreenshotKey).
const SCREENSHOT_KEY = 'i';
// An action's input offers the session ticket's pull requests (internal/action, SuggestPullRequests).
const SUGGEST_PULLS = 'pull_requests';
const POINT_ANSWERS = ['yes', 'no', 'later'];
const TITLE = 'Session Inbox';

// What a state is called, its colour and its icon (index.html).
const KIND = {
  trust: { label: 'Trust folder', cls: 's-wait', icon: 'hand' },
  question: { label: 'Question', cls: 's-wait', icon: 'question' },
  permission: { label: 'Permission', cls: 's-wait', icon: 'hand' },
  unknown: { label: 'Check terminal', cls: 's-fail', icon: 'alert' },
  working: { label: 'Working', cls: 's-work', icon: 'working' },
  idle: { label: 'Idle', cls: 's-idle', icon: 'idle' },
  done: { label: 'Done', cls: 's-done', icon: 'done' },
  ended: { label: 'Ended', cls: 's-ended', icon: 'history' },
};
// A turn that ended on an error (internal/state, Failed), and the same once you marked it as done: that one waits
// on nobody.
const FAILED = { label: 'Error', cls: 's-fail', icon: 'alert' };
const FAILED_SEEN = { label: 'Error', cls: 's-idle', icon: 'alert' };
// A working session of a group that fired nothing for a while (internal/state, EventStalled).
const STALLED = { label: 'No activity', cls: 's-fail', icon: 'alert' };
const STALLED_TEXT = 'Working, but nothing has happened for several minutes. It may have lost its connection: check the terminal.';
const SINCE_LABEL = { working: 'for', done: 'finished', idle: 'idle for' };
const sinceWord = s => (s.state.failed ? 'stopped' : SINCE_LABEL[s.state.kind] || 'waiting');
const EMPTY = {
  live: { head: 'No sessions yet', body: 'Start one with New session, or run claude-tmux in a terminal.' },
  history: { head: 'No past conversations', body: 'A conversation is kept here after its session ends.' },
};
// The diff bar is five blocks wide, like a review tool's.
const DIFF_BLOCKS = 5;
const TAB_LABEL = { conversation: 'Conversation', terminal: 'Terminal', diff: 'Changes', group: 'Group' };

const sessions = new Map();
// History: past conversations from Claude Code's transcripts that no session in the list holds, latest first.
const past = new Map();
let pastLoaded = false;
let pastQuery = '';
const tabs = new Map();
const drafts = new Map();
let selectedId = null;
const SESSION_HASH = 'session=';
// A word after the id (#session=<id>&only) shows that session alone: no sidebar, no session header.
const SOLO_WORD = 'only';
let linkedId = null;
// The sidebar lists past conversations instead of the sessions.
let showHistory = false;
// Set by the ticket chip in a row: the rail narrows to one ticket, still split into state blocks, so the
// readiness of a ticket with several sessions is read off one view instead of counted off the rail.
let ticketFilter = null;
// How many live sessions each ticket has, rebuilt per draw. A row shows its ticket as a chip only when the
// ticket has more than one, because a chip that narrows the rail to a single row buys nothing.
let tixCount = new Map();
// The groups whose rows are folded away under their header, by group id.
const foldedGroups = new Set();
// The messages each group's sessions sent each other, by group id, as last fetched for the Group tab.
const groupMessages = new Map();
let alertsOn = readSetting('alerts', true);
// Sound is off until asked for: a page that beeps unprompted is worse than one that stays quiet. Turning it
// on is the click that lets the browser open an AudioContext at all.
let soundOn = readSetting('sound', false);
let audio = null;
let term = null;
// What each part of the detail pane was last drawn from, so it is redrawn only when that changed.
let paneKey = '';
let headKey = '';
let replyKey = '';
const sending = new Set();
// Sessions whose answer found nothing to answer on the screen, by id: the seq of the state it was for. The
// buttons of that state stay locked; a new state brings them back.
const nothingOnScreen = new Map();
let closeArmed = null;
let renamingId = null;
let repoList = null;
// The first message typed on the start screen (start.js), kept while other sessions come and go.
let startDraft = '';
// Files the Changes tab shows expanded, by path, so a Refresh keeps them open.
const openDiffFiles = new Set();
// The session the Changes tab last loaded and its uncommitted paths, which the commit dialog commits.
let shownDiff = null;
// GET /api/config: which optional buttons have something behind them (hidden until it says so), the prefix left
// out of repository names, and the origin that may frame the page.
let pageConfig = { ide: false, stripPrefix: '', embedOrigin: '', primaryActions: [], secondaryActions: [], presets: [], screenshots: false };
// Answers to a finished turn's numbered questions, by `${session id}:${seq}`, so a new turn starts empty: a Map of
// the point's number to {v: one of POINT_ANSWERS or '', note}.
const pointAnswers = new Map();
// The screenshot attached to a session's next message, by session id: {name, path, takenAt}.
const shots = new Map();
// The screenshot attached to the first message of a session not started yet, shared by the start screen and the
// New session dialog as startDraft is.
let startShot = null;
// The action waiting for its second click, and the actions on their way, by actionKey.
let armedAction = null;
const runningActions = new Set();
// The open Actions menu: which list, the search, the selected row, and the action whose input field is open.
let menu = null;
let stream = null;
