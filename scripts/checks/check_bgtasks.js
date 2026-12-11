// Fails the build when the Background Tasks view breaks its promises: every kind of start and end record is read from
// main and subagent logs; output that only quotes such a record is ignored; old unfinished tasks stay (marked stale);
// the process and token labels follow the data; later scans read only new bytes; and the page draws rows as text.
// Also: which tasks count as dead or probably dead; the sidebar button, row counts and filtered list agree on them;
// one scan worker serves both views; dismissing is saved and reversible; and the stop instruction is copied.
// Runs the compiled bgTask*.js and the sidebar page on temporary files, with stand-ins for vscode and the worker.
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const Module = require('module');
const { createHarness } = require('./webview_harness');

const ROOT = path.join(__dirname, '..', '..');
const OUT = process.env.CCS_OUT || path.join(ROOT, 'out');
const { BgTaskScanner, RECENT_MS } = require(path.join(OUT, 'bgTaskScan.js'));
const { feedLine, newFacts } = require(path.join(OUT, 'bgTaskParse.js'));
const { bgTasksHtml } = require(path.join(OUT, 'bgTaskHtml.js'));
const { BgTaskFeed, deadCounts, taskKey } = require(path.join(OUT, 'bgTaskFeed.js'));
const failures = [];
const check = (what, cond) => { if (!cond) { failures.push(what); } };

const HOUR = 3600000;
const NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const SID = '00000000-0000-4000-8000-000000000001';
const outPath = (id, sid = SID) => 'C:\\Temp\\claude\\abc\\' + sid + '\\tasks\\' + id + '.output';

let uses = 0;
/** A tool call and its result, as the two rows a transcript holds. `tur` is the structured result of a main log. */
function call(at, name, input, text, tur, extra = {}) {
  const id = 'toolu_' + (++uses);
  return [
    { type: 'assistant', timestamp: iso(at), message: { content: [{ type: 'tool_use', id, name, input }] } },
    { type: 'user', timestamp: iso(at), message: { content: [{ type: 'tool_result', tool_use_id: id, content: text, ...extra }] }, ...(tur ? { toolUseResult: tur } : {}) },
  ];
}
const mainShell = (at, id) => call(at, 'Bash', { command: 'sleep 999', description: 'Main ' + id, run_in_background: true }, 'Command running in background with ID: ' + id + '. Output is being written to: ' + outPath(id), { backgroundTaskId: id });
const subShell = (at, id) => call(at, 'Bash', { command: 'tail -f log ' + id, run_in_background: true }, 'Command running in background with ID: ' + id + '. Output is being written to: ' + outPath(id) + '. You will be notified.');
const agent = (at, id) => call(at, 'Agent', { description: 'Agent ' + id }, 'Async agent launched successfully.\nagentId: ' + id, { status: 'async_launched', agentId: id, description: 'Agent ' + id });
const done = (id) => '<task-notification>\n<task-id>' + id + '</task-id>\n<status>completed</status>\n<summary>done</summary>\n</task-notification>';
const event = (id) => '<task-notification>\n<task-id>' + id + '</task-id>\n<summary>Monitor event: "x"</summary>\n<event>line</event>\n</task-notification>';
const asUser = (at, s) => ({ type: 'user', timestamp: iso(at), message: { content: s } });
const asQueue = (at, s) => ({ type: 'queue-operation', operation: 'enqueue', timestamp: iso(at), content: s });
const asAttachment = (at, s) => ({ type: 'attachment', timestamp: iso(at), attachment: { type: 'queued_command', prompt: s } });
const reply = (at, id, tokens) => ({ type: 'assistant', timestamp: iso(at), message: { id, model: 'claude-sonnet', content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: tokens, output_tokens: tokens, cache_read_input_tokens: 5 } } });
const lines = (rows) => rows.flat().map((r) => JSON.stringify(r) + '\n').join('');

/** Parses rows the way one file of session SID would be. */
function parse(...rows) {
  const f = newFacts(SID);
  rows.flat().forEach((r) => feedLine(f, Buffer.from(JSON.stringify(r)), 0));
  return f;
}
const open = (f) => Object.keys(f.starts).filter((id) => !(f.ends[id] >= f.starts[id].at)).sort();

function parserChecks() {
  const t = NOW - HOUR;
  let f = parse(mainShell(t, 'bmain'), subShell(t, 'bsub'));
  check('shell: structured and text-only launches are both read', open(f).join() === 'bmain,bsub');
  check('shell: description or command and output path are kept', f.starts.bmain.desc === 'Main bmain' && f.starts.bsub.desc === 'tail -f log bsub' && f.starts.bsub.out === outPath('bsub'));
  const moved = call(t, 'Bash', { command: 'x' }, 'some output\nCommand did not complete within its 120s timeout and was moved to the background (ID: bmoved). Output is being written to: ' + outPath('bmoved') + '. More.');
  check('shell: a command moved to the background after output is read', open(parse(moved)).join() === 'bmoved');
  const quoted = call(t, 'Bash', { command: 'grep' }, '{"t":"Command running in background with ID: bfake. Output is being written to: ' + outPath('bfake') + '"}');
  const foreign = call(t, 'Bash', { command: 'cat' }, 'Command running in background with ID: bother. Output is being written to: ' + outPath('bother', 'another-session'));
  const reading = call(t, 'Read', { file_path: 'x' }, 'Command running in background with ID: bread. Output is being written to: ' + outPath('bread'));
  check('shell: output that only quotes a launch is ignored', open(parse(quoted, foreign, reading)).length === 0);

  for (const [name, wrap] of [['user', asUser], ['queue', asQueue], ['attachment', asAttachment]]) {
    check('end: a notice as a ' + name + ' row closes the task', open(parse(subShell(t, 'bsub'), wrap(t + 1, done('bsub')))).length === 0);
  }
  check('end: a notice quoted inside a prompt closes nothing', open(parse(subShell(t, 'bsub'), asUser(t + 1, 'Look at this: ' + done('bsub')))).length === 1);
  const stop = call(t + 1, 'TaskStop', { task_id: 'bsub' }, '{"message":"Successfully stopped task: bsub (x)","task_id":"bsub"}');
  check('end: TaskStop closes the task', open(parse(subShell(t, 'bsub'), stop)).length === 0);
  const polled = call(t + 1, 'TaskOutput', { task_id: 'bsub' }, '<retrieval_status>success</retrieval_status>\n<task_id>bsub</task_id>\n<status>completed</status>');
  check('end: TaskOutput reporting completion closes the task', open(parse(subShell(t, 'bsub'), polled)).length === 0);

  const subMonitor = call(t, 'Monitor', { description: 'watch', timeout_ms: 300000 }, 'Monitor started (task bmon, expires in 5m unless the source ends first).');
  const mainMonitor = call(t, 'Monitor', { description: 'watch', persistent: true }, 'Monitor started (task bmon2, persistent).', { taskId: 'bmon2', timeoutMs: 0, persistent: true });
  f = parse(subMonitor, mainMonitor, asUser(t + 1, event('bmon2')));
  check('monitor: both shapes are read, with timeout and persistence', open(f).join() === 'bmon,bmon2' && f.starts.bmon.timeoutMs === 300000 && f.starts.bmon2.persistent === true);
  check('monitor: an event is activity, not an end', f.events.bmon2 === t + 1 && open(f).includes('bmon2'));
  f = parse(mainMonitor, asUser(t + 1, event('bmon2')), reply(t + 2, 'm1', 10), asUser(t + 3, 'a new prompt'), reply(t + 4, 'm2', 10));
  check('monitor: only replies to its events are billed to it', f.wakes.bmon2.length === 1 && f.usage.length === 2);

  const cron = call(t, 'CronCreate', { cron: '1 * * * *', prompt: 'check build' }, 'Scheduled recurring job c0ffee (1 * * * *).', { id: 'c0ffee', recurring: true, durable: false, humanSchedule: 'hourly', nextFireAt: NOW + HOUR });
  check('cron: a job is read', open(parse(cron)).join() === 'c0ffee' && parse(cron).starts.c0ffee.schedule === 'hourly');
  check('cron: CronDelete closes it', open(parse(cron, call(t + 1, 'CronDelete', { id: 'c0ffee' }, 'Cancelled job c0ffee.'))).length === 0);

  const resume = call(t + 2, 'SendMessage', { to: 'aaa', summary: 'more' }, '{"success":true,"resumedAgentId":"aaa"}', { success: true, resumedAgentId: 'aaa' });
  check('agent: a finished agent that is resumed is open again', open(parse(agent(t, 'aaa'), asUser(t + 1, done('aaa')), resume)).join() === 'aaa');
  check('agent: a text-only launch inside a subagent is read', open(parse(call(t, 'Agent', { description: 'd' }, 'Async agent launched successfully.\nagentId: nested1 (internal)'))).join() === 'nested1');
  const logged = { type: 'api-request-blob', timestamp: iso(t), content: done('bsub') };
  check('request logs are ignored', open(parse(subShell(t, 'bsub'), logged)).length === 1);
}

async function scannerChecks(tmp) {
  const root = path.join(tmp, 'projects'), proj = path.join(root, 'd--work-demo'), sessions = path.join(tmp, 'sessions');
  const subDir = path.join(proj, SID, 'subagents');
  fs.mkdirSync(subDir, { recursive: true });
  fs.mkdirSync(sessions);
  const main = path.join(proj, SID + '.jsonl');
  const old = NOW - 100 * HOUR;
  // An old shell and an agent of the main chat; the agent started a shell of its own and is still replying.
  fs.writeFileSync(main, lines([
    { type: 'user', timestamp: iso(old), cwd: 'd:\\work\\demo', message: { content: 'hi' } }, { type: 'ai-title', aiTitle: 'Demo chat' },
    ...mainShell(old, 'boldshell'), ...agent(NOW - 60000, 'abusy'),
    ...call(old, 'Monitor', { description: 'expired', timeout_ms: 1000 }, 'Monitor started (task bgone).', { taskId: 'bgone', timeoutMs: 1000, persistent: false }),
  ]));
  const sub = path.join(subDir, 'agent-abusy.jsonl');
  fs.writeFileSync(sub, lines([...subShell(NOW - 50000, 'bchild'), reply(NOW - 40000, 'r1', 100), reply(NOW - 40000, 'r1', 100)]));
  fs.writeFileSync(path.join(subDir, 'agent-abusy.meta.json'), JSON.stringify({ description: 'Busy helper', finished: true }));
  // The session's process started after the old shell and before the agent.
  fs.writeFileSync(path.join(sessions, '4242.json'), JSON.stringify({ pid: 4242, sessionId: SID, startedAt: NOW - HOUR }));
  const cache = path.join(tmp, 'cache.json');
  const scanner = new BgTaskScanner({ root, sessions, cache }, (pid) => pid === 4242);
  let r = await scanner.scan();
  const by = () => Object.fromEntries(r.rows.map((x) => [x.id, x]));
  let m = by();
  check('scan: open tasks of main and subagent logs, expired monitor dropped', Object.keys(m).sort().join() === 'abusy,bchild,boldshell');
  check('scan: an old task stays, marked stale', m.boldshell?.stale === true && m.abusy?.stale === false);
  check('scan: a task older than the live process is not credited to it', m.boldshell?.process === 'earlier' && m.abusy?.process === 'alive');
  check('scan: an agent with recent replies is burning, counted once per reply', m.abusy?.cost === 'burning' && m.abusy.tokens.io === 200 && m.abusy.tokens.cache === 5);
  check('scan: a shell has no token number', m.bchild?.cost === 'idle' && m.bchild.tokens === null);
  check('scan: the subagent shell names its owner, chat and project', m.bchild?.inSubagent && m.bchild.owner === 'Busy helper' && m.bchild.ownerEnded && m.bchild.title === 'Demo chat' && m.bchild.project === 'demo');
  check('scan: burning rows come first', r.rows[0].id === 'abusy');
  check('ids: project folder, transcript path, subagent ids and output files come from the scan', m.bchild?.projectDir === 'd--work-demo' && m.bchild.transcript === main && m.bchild.ownerId === 'abusy' && m.bchild.agentId === '' && m.abusy.agentId === 'abusy' && m.abusy.ownerId === '' && m.boldshell.outFile === outPath('boldshell') && m.bchild.outFile === outPath('bchild') && m.abusy.outFile === sub);
  check('ids: a live session process gives its PID; an exited one still names it; none is never invented', m.abusy?.pid === 4242 && m.abusy.pidState === 'running');
  check('dead: an orphaned silent task counts; a burning one and a quiet one of a live process do not', m.boldshell?.dead === true && m.abusy?.dead === false && m.bchild?.dead === false);

  r = await scanner.scan(undefined, NOW + RECENT_MS + 60000);
  check('scan: usage older than the window stops counting', by().abusy?.cost === 'idle' && by().abusy.tokens.io === 0);

  // The same logs with no live process: recent signs of life keep a task off the count until they age out.
  const orphaned = new BgTaskScanner({ root, sessions }, () => false);
  const soon = Object.fromEntries((await orphaned.scan()).rows.map((x) => [x.id, x]));
  check('ids: the PID of a session process that is gone is shown as exited', soon.abusy?.pid === 4242 && soon.abusy.pidState === 'exited');
  const noFile = Object.fromEntries((await new BgTaskScanner({ root, sessions: path.join(tmp, 'nosessions') }, () => false).scan()).rows.map((x) => [x.id, x]));
  check('ids: with no session file there is no PID and none is made up', noFile.abusy?.pid === 0 && noFile.abusy.pidState === 'none');
  check('dead: an orphaned task that is burning does not count; one with no sign of life does', soon.abusy?.dead === false && soon.bchild?.dead === true);
  const later = Object.fromEntries((await orphaned.scan(undefined, NOW + 2 * RECENT_MS)).rows.map((x) => [x.id, x]));
  check('dead: once its activity has aged out the orphaned agent counts', later.abusy?.dead === true);
  // A live process, but silent past the stale limit.
  const silent = Object.fromEntries((await scanner.scan(undefined, NOW + 7 * HOUR)).rows.map((x) => [x.id, x]));
  check('dead: a stale task of a live process counts', silent.abusy?.process === 'alive' && silent.abusy.dead === true);

  // Unchanged files are not opened again; an appended end record in the parent closes the subagent's shell.
  const opened = [], realOpen = fs.promises.open;
  fs.promises.open = (...a) => { opened.push(path.basename(String(a[0]))); return realOpen.apply(fs.promises, a); };
  try {
    await scanner.scan();
    check('scan: unchanged logs are not opened again', opened.length === 0);
    const notice = JSON.stringify(asAttachment(NOW, done('bchild')));
    fs.appendFileSync(main, notice.slice(0, 20));
    r = await scanner.scan();
    check('scan: a half-written line waits', !!by().bchild);
    fs.appendFileSync(main, notice.slice(20) + '\n');
    r = await scanner.scan();
    check('scan: an end record in the parent closes a subagent shell', !by().bchild && !!by().boldshell);
    check('scan: only the log that grew is read', opened.length > 0 && opened.every((n) => n === SID + '.jsonl'));
    opened.length = 0;
    const again = await new BgTaskScanner({ root, sessions, cache }, () => false).scan();
    check('cache: a new scanner gets the same tasks without reading a log', opened.length === 0 && again.rows.map((x) => x.id).sort().join() === 'abusy,boldshell');
    check('scan: with no live process every task is orphaned', again.rows.every((x) => x.process === 'dead'));
  } finally { fs.promises.open = realOpen; }
  fs.rmSync(main);
  fs.rmSync(path.join(proj, SID), { recursive: true });
  check('scan: a deleted chat takes its tasks with it', (await scanner.scan()).rows.length === 0);
  return m;
}

/** Runs the page script on a minimal DOM and reads back the text it drew. */
function pageChecks(rows) {
  const mk = (tag) => ({ tag, kids: [], dataset: {}, listeners: {}, checked: false, own: '',
    append(...k) { this.kids.push(...k); }, addEventListener(t, f) { this.listeners[t] = f; },
    get textContent() { return this.own + this.kids.map((k) => k.textContent).join('\n'); },
    set textContent(v) { this.own = String(v); this.kids = []; } });
  const els = {}, posted = [], win = {};
  const context = vm.createContext({
    document: { getElementById: (i) => (els[i] ??= mk(i)), createElement: mk, querySelectorAll: () => [] },
    window: { addEventListener: (t, f) => { win[t] = f; } },
    acquireVsCodeApi: () => ({ postMessage: (x) => posted.push(x), getState: () => undefined, setState: () => {} }),
  });
  vm.runInContext(/<script nonce="[^"]*">([\s\S]*?)<\/script>/.exec(bgTasksHtml())[1], context);
  check('page: asks for data once ready', posted[0]?.type === 'ready');
  win.message({ data: { type: 'progress', done: 50, total: 90 } });
  check('page: shows scan progress', els.status.textContent.includes('50 of 90'));
  const hostile = { ...rows.boldshell, current: true, desc: '<img src=x>' };
  win.message({ data: { type: 'result', scope: 'demo', rows: [{ ...rows.abusy, current: true }, hostile], files: 2, unread: 0, at: NOW } });
  const text = els.list.textContent;
  check('page: draws both rows under their groups', text.includes('Using tokens now (1 task)') && text.includes('Session process gone (orphaned) (1 task)'));
  check('page: labels cost, process and age', text.includes('Burning tokens') && text.includes('Orphaned') && text.includes('Stale') && text.includes('A shell command uses no tokens itself'));
  check('page: command text stays text', text.includes('<img src=x>'));
  const find = (e) => (e.tag === 'button' ? e : e.kids.map(find).find(Boolean));
  const button = find(els.list);
  button.listeners.click();
  check('page: Open session posts the chat id and shows it', posted.at(-1).type === 'open' && posted.at(-1).id === SID && button.disabled === true);
  // Identifiers: shown as selectable text lines, and a Copy details action posts the task's key.
  check('ids: the row shows task id, session id, PID state, subagent id and output path', ['Task id: abusy', 'Session id: ' + SID, 'Session PID: 4242 (running)', 'Subagent id: abusy', 'Agent log: '].every((t) => text.includes(t)));
  check('ids: a shell says its own OS PID is unknown, and an exited session PID reads "no longer running"', text.includes('Shell OS PID: unknown') && text.includes('Output file: ' + outPath('boldshell')) && text.includes('Session PID: 4242 (running)'));
  const T = JSON.parse(JSON.stringify(require(path.join(OUT, 'stringsBgTasks.js')).BG_TASK_STRINGS)), fill = require(path.join(OUT, 'l10nTable.js')).msgFill, ids = require(path.join(OUT, 'bgTaskIds.js')).idLines;
  const base = { id: 't1', kind: 'agent', session: SID, pid: 0, pidState: 'none', agentId: 't1', ownerId: '', outFile: '', transcript: '' };
  check('ids: an exited session PID reads "no longer running"; none known is said, not invented', ids({ ...base, pid: 99, pidState: 'exited' }, T, fill).includes('Session PID: 99 (no longer running)') && ids(base, T, fill).includes('Session PID: not recorded (no session file names one)'));
  check('ids: only a shell mentions its own unknown OS PID; an agent shows its subagent id', !ids(base, T, fill).some((l) => l.includes('Shell OS PID')) && ids(base, T, fill).includes('Subagent id: t1') && ids({ ...base, kind: 'shell', agentId: '' }, T, fill).includes(T.idsShellPid));
  const dbtn = (e) => (e.tag === 'button' && e.textContent === 'Copy details' ? e : e.kids.map(dbtn).find(Boolean));
  const copyBtn = dbtn(els.list);
  copyBtn.listeners.click();
  check('ids: Copy details posts the task key and disables itself', posted.at(-1).type === 'copyDetails' && copyBtn.disabled === true);
  win.message({ data: { type: 'detailsDone', key: undefined } });
  els.hide.checked = true;
  els.hide.listeners.change();
  check('page: orphaned rows can be hidden', !els.list.textContent.includes('<img src=x>'));
  els.hide.checked = false;
  els.hide.listeners.change();

  // The filtered list a sidebar click opens: only dead tasks, with the count that was clicked in its heading.
  const view = (r, key, o) => ({ ...r, key, dismissed: false, current: true, ...o });
  const dead = view(rows.boldshell, 'k1', { desc: 'dead one' });
  const elsewhere = view(rows.boldshell, 'k2', { desc: 'dead elsewhere', session: 'other', process: 'dead' });
  const running = view(rows.bchild, 'k3', { desc: 'live one' });
  const result = (list) => win.message({ data: { type: 'result', scope: 'demo', rows: list, files: 2, unread: 0, at: NOW } });
  result([dead, elsewhere, running]);
  win.message({ data: { type: 'focus', focus: { session: '' } } });
  check('page: the filtered list holds exactly the dead tasks', els.focustext.textContent === '2 dead or probably dead tasks in demo' && els.list.textContent.includes('dead one') && els.list.textContent.includes('dead elsewhere') && !els.list.textContent.includes('live one'));
  check('page: counted tasks are marked probably dead', els.list.textContent.includes('Probably dead'));
  // Scope: the list holds this project's tasks until "All projects" is switched on; the heading names the scope.
  const foreign = view(rows.boldshell, 'k9', { desc: 'dead in another project', current: false });
  win.message({ data: { type: 'result', scope: 'demo', rows: [dead, elsewhere, running, foreign], files: 2, unread: 0, at: NOW } });
  check('scope: the heading counts only this project and names it', els.focustext.textContent === '2 dead or probably dead tasks in demo' && !els.list.textContent.includes('dead in another project') && els.scopetext.textContent === 'Showing: project demo');
  els.allprojects.checked = true;
  els.allprojects.listeners.change();
  check('scope: All projects adds the other projects and the heading says so', els.focustext.textContent === '3 dead or probably dead tasks in all projects' && els.list.textContent.includes('dead in another project') && els.scopetext.textContent === 'Showing: all projects');
  win.message({ data: { type: 'focus', focus: { session: '' }, scope: 'demo' } });
  check('scope: clicking from the sidebar puts the tab back on the current project', els.allprojects.checked === false && els.focustext.textContent === '2 dead or probably dead tasks in demo');
  win.message({ data: { type: 'result', scope: 'demo', rows: [dead, elsewhere, running], files: 2, unread: 0, at: NOW } });
  win.message({ data: { type: 'focus', focus: { session: SID } } });
  check('page: a row count shows that session only', els.focustext.textContent === '1 dead or probably dead task in this session' && !els.list.textContent.includes('dead elsewhere'));
  els.showall.listeners.click();
  check('page: Show all tasks lifts the filter', els.focusbar.hidden === true && els.list.textContent.includes('live one'));

  const buttons = (e) => [...(e.tag === 'button' ? [e] : []), ...e.kids.flatMap(buttons)];
  const press = (label) => { const b = buttons(els.list).find((x) => x.textContent === label); b?.listeners.click(); return b; };
  result([running]);
  const stopButton = press('Copy stop instruction');
  check('page: a task of a running process offers the stop instruction', posted.at(-1).type === 'stop' && posted.at(-1).key === 'k3' && stopButton.disabled === true);
  result([elsewhere]);
  check('page: an orphaned task offers no stop instruction', !buttons(els.list).some((x) => x.textContent === 'Copy stop instruction'));
  press('Dismiss');
  check('page: Dismiss posts that task', posted.at(-1).type === 'dismiss' && posted.at(-1).keys.join() === 'k2');
  result([dead, elsewhere, running]);
  els.dismissall.listeners.click();
  check('page: Dismiss all orphaned takes only orphaned tasks', els.dismissall.textContent === 'Dismiss all orphaned (2)' && posted.at(-1).keys.sort().join() === 'k1,k2');
  win.message({ data: { type: 'dismissed', keys: ['k1', 'k2'] } });
  buttons(els.notice).find((x) => x.textContent === 'Undo').listeners.click();
  check('page: a dismiss is confirmed and can be undone', els.notice.textContent.includes('Dismissed 2 tasks.') && posted.at(-1).type === 'restore' && posted.at(-1).keys.join() === 'k1,k2');
  result([{ ...dead, dismissed: true }, running]);
  check('page: a dismissed task leaves the list but is counted as dismissed', !els.list.textContent.includes('dead one') && els.gonetext.textContent === 'Show dismissed (1)' && els.gonebox.hidden === false);
  els.showgone.checked = true;
  els.showgone.listeners.change();
  press('Restore');
  check('page: dismissed tasks can be shown and restored', els.list.textContent.includes('dead one') && posted.at(-1).type === 'restore' && posted.at(-1).keys.join() === 'k1');

  win.message({ data: { type: 'failed', message: 'boom' } });
  check('page: a failed scan is shown', els.error.textContent.includes('boom'));
}

/** A stand-in scan worker: records what it is asked and lets the check answer. */
function fakeWorker() {
  const w = { on: (t, f) => { w[t] = f; }, asked: 0, postMessage: () => { w.asked++; }, terminate: () => { w.ended = true; } };
  return w;
}
const SID2 = '00000000-0000-4000-8000-000000000002', SID3 = '00000000-0000-4000-8000-000000000003', SID4 = '00000000-0000-4000-8000-000000000004';
/**
 * Two dead tasks of one session (this window's project), one dead task of another project, and one that is not dead.
 * `t`: transcript paths per session; the default names none, which only the feed checks use.
 */
const scanned = (at, t = {}) => ({ type: 'result', files: 1, unread: 0, at, rows: [
  { id: 'a', startedAt: 1, session: SID, kind: 'shell', dead: true, projectDir: 'd--work-demo', transcript: t[SID] ?? '' },
  { id: 'b', startedAt: 1, session: SID, kind: 'cron', dead: true, projectDir: 'd--work-demo', transcript: t[SID] ?? '' },
  { id: 'c', startedAt: 1, session: SID2, kind: 'shell', dead: true, projectDir: 'd--other', transcript: t[SID2] ?? '' },
  { id: 'd', startedAt: 1, session: SID, kind: 'shell', dead: false, projectDir: 'd--work-demo', transcript: t[SID] ?? '' },
  { id: 'e', startedAt: 1, session: SID3, kind: 'shell', dead: true, projectDir: 'd--work-demo', transcript: t[SID3] ?? '' },
  { id: 'f', startedAt: 1, session: SID4, kind: 'shell', dead: true, projectDir: 'd--work-demo', transcript: t[SID4] ?? '' },
] });

async function feedChecks() {
  let saved = [], spawned = 0;
  const workers = [], got = [];
  const feed = new BgTaskFeed(() => { spawned++; workers.push(fakeWorker()); return workers.at(-1); }, { get: () => saved, set: async (k) => { saved = k; } }, () => {});
  feed.listen((m) => got.push(m));
  feed.scan();
  feed.scan();
  check('feed: both views share one worker', spawned === 1 && workers[0].asked === 2);
  workers[0].message(scanned(NOW));
  let c = deadCounts(feed.result().rows);
  check('feed: counts each dead task once, per session and in total', c.total === 5 && c.sessions[SID] === 2 && c.sessions[SID2] === 1);
  await feed.dismiss([taskKey({ id: 'a', startedAt: 1 })]);
  c = deadCounts(got.at(-1).rows);
  check('feed: a dismissed task is saved, flagged and no longer counted', saved.join() === 'a:1' && c.total === 4 && c.sessions[SID] === 1 && got.at(-1).rows.length === 6);
  await feed.restore(['a:1']);
  check('feed: restoring counts it again', saved.length === 0 && deadCounts(got.at(-1).rows).total === 5);
  // Scope: with a project rule, only that project's tasks are counted unless every project is asked for.
  const own = [];
  const scoped = new BgTaskFeed(() => { own.push(fakeWorker()); return own.at(-1); }, { get: () => [], set: async () => {} }, () => {}, (r) => r.projectDir === 'd--work-demo');
  scoped.scan();
  own[0].message(scanned(NOW));
  const sr = scoped.result().rows;
  check('scope: rows of this project are flagged current and the others are not', sr.filter((r) => r.current).length === 5 && !sr.find((r) => r.id === 'c').current);
  check('scope: the count is of this project only; All projects counts the other one too', deadCounts(sr).total === 4 && !deadCounts(sr).sessions[SID2] && deadCounts(sr, true).total === 5);
  scoped.dispose();
  workers[0].error(new Error('crash'));
  feed.scan();
  check('feed: a crashed worker is reported and replaced', got.some((m) => m.type === 'failed') && spawned === 2);
  feed.dispose();
  check('feed: dispose ends the worker', workers[1].ended === true);
}

/** The host side with a stand-in vscode: sidebar counts, the tab filter, the stop instruction and dismissing. */
async function hostChecks() {
  const shown = [], toSidebar = [], toPage = [], opened = [], subscriptions = [], state = {};
  let clipboard = '', onMessage, panels = 0;
  const fill = (m, ...a) => m.replace(/\{(\d)\}/g, (all, i) => a[i] ?? all);
  const say = (m) => { shown.push(m); return Promise.resolve(); };
  const vscode = {
    l10n: { t: fill }, ViewColumn: { Active: -1 },
    env: { clipboard: { writeText: async (t) => { clipboard = t; } } },
    commands: { registerCommand: () => ({ dispose() {} }) },
    window: {
      showInformationMessage: say, showWarningMessage: say, showErrorMessage: say,
      createWebviewPanel: () => { panels++; return { visible: true, reveal() {}, dispose() {}, onDidChangeViewState: () => ({ dispose() {} }), onDidDispose() {},
        webview: { onDidReceiveMessage: (f) => { onMessage = f; return { dispose() {} }; }, postMessage: async (m) => { toPage.push(m); } } }; },
    },
  };
  const load = Module._load;
  Module._load = function (request, ...rest) { return request === 'vscode' ? vscode : load.call(this, request, ...rest); };
  let registerBgTasks;
  try { ({ registerBgTasks } = require(path.join(OUT, 'bgTaskPanel.js'))); } finally { Module._load = load; }
  const worker = fakeWorker();
  const ctx = { subscriptions, globalState: { get: (k, d) => state[k] ?? d, update: async (k, v) => { state[k] = v; } } };
  // Transcripts on disk: a real one, an empty one, one of another project, and a missing one.
  const tdir = fs.mkdtempSync(path.join(process.env.CCS_TMP || os.tmpdir(), 'ccs-bgopen-'));
  const tf = (id, body) => { const f = path.join(tdir, id + '.jsonl'); if (body !== undefined) { fs.writeFileSync(f, body); } return f; };
  const paths = { [SID]: tf(SID, '{"type":"user"}\n'), [SID2]: tf(SID2, '{"type":"user"}\n'), [SID3]: tf(SID3, ''), [SID4]: tf(SID4) };
  // The window's folder maps to the transcript folder 'd--work-demo' by the same rule the session list uses.
  const ui = registerBgTasks(ctx, { open: async (id) => { opened.push(id); }, folders: () => ['d:\\work\\demo'], log: () => {}, spawn: () => worker, sidebar: { post: (m) => toSidebar.push(m), visible: () => true } });
  try {
    ui.sidebarShown();
    check('host: showing the sidebar starts a scan and says nothing yet', worker.asked === 1 && toSidebar.length === 0);
    worker.message(scanned(Date.now(), paths));
    check('host: the sidebar gets the counts of this project only, with its name', toSidebar.at(-1).type === 'deadTasks' && toSidebar.at(-1).total === 4 && toSidebar.at(-1).scope === 'demo' && toSidebar.at(-1).sessions[SID2] === undefined);
    ui.showDead(SID);
    await onMessage({ type: 'ready' });
    check('host: the tab opens filtered, with the same result', panels === 1 && toPage.some((m) => m.type === 'focus' && m.focus.session === SID) && toPage.some((m) => m.type === 'result' && m.rows.length === 6 && m.scope === 'demo' && m.rows.find((r) => r.id === 'c').current === false));
    ui.showDead('');
    check('host: a second click reuses the tab and changes its filter', panels === 1 && toPage.some((m) => m.type === 'focus' && m.focus.session === ''));
    await onMessage({ type: 'stop', key: 'a:1' });
    check('host: the stop instruction is copied, the session opened and both confirmed', clipboard === 'Stop background task a.' && opened.join() === SID && shown.at(-1).includes('Stop instruction copied') && toPage.at(-1).type === 'stopDone');
    await onMessage({ type: 'stop', key: 'b:1' });
    check('host: a scheduled job gets its own sentence', clipboard === 'Delete scheduled job b.');
    await onMessage({ type: 'stop', key: 'nope' });
    check('host: an unknown task is answered, not copied', clipboard === 'Delete scheduled job b.' && shown.at(-1).includes('no longer in the list'));
    await onMessage({ type: 'dismiss', keys: ['a:1', 7] });
    check('host: dismissing is persisted, confirmed and lowers the sidebar count', state['saropaChats.dismissedBgTasks'].join() === 'a:1' && toPage.at(-1).type === 'dismissed' && toSidebar.at(-1).total === 3);
    await onMessage({ type: 'restore', keys: ['a:1'] });
    check('host: restoring raises it again', toSidebar.at(-1).total === 4 && toPage.at(-1).type === 'restored');

    // Opening a session: only one whose transcript has content opens; every refusal says why and names the file.
    opened.length = 0;
    await onMessage({ type: 'open', id: SID, key: 'a:1' });
    check('open: a session with a transcript opens', opened.join() === SID && toPage.at(-1).type === 'opened');
    await onMessage({ type: 'open', id: SID4, key: 'f:1' });
    check('open: a missing transcript is not opened; the reason and the path are shown', opened.length === 1 && shown.at(-1).includes('does not exist') && shown.at(-1).includes(paths[SID4]) && toPage.at(-1).type === 'opened');
    await onMessage({ type: 'open', id: SID3, key: 'e:1' });
    check('open: an empty transcript is not opened; the reason and the path are shown', opened.length === 1 && shown.at(-1).includes('is empty') && shown.at(-1).includes(paths[SID3]));
    await onMessage({ type: 'open', id: SID2, key: 'c:1' });
    check('open: a session of another project asks first and is not opened unasked', opened.length === 1 && shown.at(-1).includes('another project') && shown.at(-1).includes(paths[SID2]));
    await onMessage({ type: 'stop', key: 'f:1' });
    check('open: the stop instruction is still copied when the session cannot be opened', clipboard === 'Stop background task f.' && opened.length === 1 && shown.some((m) => m.includes('does not exist')));
    await onMessage({ type: 'copyDetails', key: 'a:1' });
    check('ids: Copy details copies the identifier lines', clipboard.includes('Task id: a') && clipboard.includes('Session id: ' + SID) && clipboard.includes('Shell OS PID: unknown') && toPage.at(-1).type === 'detailsDone');
  } finally { subscriptions.forEach((x) => x.dispose()); fs.rmSync(tdir, { recursive: true, force: true }); } // clears the refresh timer, so the check can exit
}

/** The sidebar page: the red button, the row counts and what a click on each sends. */
function sidebarChecks() {
  const H = createHarness({ page: require(path.join(OUT, 'webview.js')).html(), name: 'sidebar', width: 400 });
  const { els, run, deliver, posted } = H;
  H.start();
  run('{const real=patch;patch=function(el,h){el.innerHTML=h;return real(el,h);};}', 'wrap patch');
  const wrap = els.get('deadw'), list = els.get('list');
  check('sidebar: the button is hidden before any count', wrap.hidden === true);
  deliver({ type: 'restore', max: 500, state: { query: '', results: [], searched: '', subs: true, when: 'any', sort: 'time' }, history: [] });
  deliver({ type: 'sessions', sn: 0, rows: [{ id: SID, title: 'Owner', hits: 0, last: NOW, snippet: '', ranges: [], score: 0, project: 'p' }], total: 1, arch: [], archTotal: 0, max: 500 });
  deliver({ type: 'deadTasks', total: 3, sessions: { [SID]: 2 }, scope: 'demo' });
  check('sidebar: the button shows the total and names its project', wrap.hidden === false && els.get('deadt').textContent === '3 dead or probably dead tasks in demo');
  check('sidebar: the owning row shows its count as a button', /<button type="button" class="dtc" data-a="dead" aria-label="2 dead or probably dead tasks in this session"/.test(list.innerHTML));
  els.get('deadb')._l.click[0]();
  check('sidebar: the button asks for the whole list', posted.at(-1).type === 'showDeadTasks' && posted.at(-1).id === undefined);
  const row = { dataset: { id: SID } }, badge = { dataset: { a: 'dead' } };
  list._l.click[0]({ target: { closest: (sel) => (sel === '.r' ? row : sel === '[data-a]' ? badge : null) }, stopPropagation() {} });
  check('sidebar: a row count asks for that session and does not open the chat', posted.at(-1).type === 'showDeadTasks' && posted.at(-1).id === SID && !posted.some((p) => p.type === 'open'));
  // A search or any filter hides the button and the row counts; clearing it brings both back.
  const q = els.get('q');
  q.value = 'needle';
  q._l.input.forEach((f) => f());
  check('search: typing a query hides the button at once', wrap.hidden === true);
  deliver({ type: 'results', results: [{ id: SID, title: 'Owner', hits: 2, last: NOW, snippet: 'x needle', ranges: [], score: 1, project: 'p' }], searched: '' });
  check('search: results show no dead task counts and the button stays hidden', wrap.hidden === true && !list.innerHTML.includes('class="dtc"'));
  q.value = '';
  q._l.input.forEach((f) => f());
  deliver({ type: 'results', results: [], searched: '' });
  check('search: clearing the query brings the button back', wrap.hidden === false);
  run('stOn=new Set(["active"]);rerender();', 'status filter on');
  check('filter: a status filter hides the button', wrap.hidden === true);
  run('stOn=new Set(STATUS_KEYS);rerender();', 'status filter off');
  check('filter: clearing the filter brings it back', wrap.hidden === false);
  // Warning, not error: the theme's warning tokens and no error token anywhere in the dead task styles.
  const { DEAD_CSS } = require(path.join(OUT, 'webviewDead.js'));
  check('color: the button and counts use the warning tokens, never the error tokens', DEAD_CSS.includes('--vscode-statusBarItem-warningBackground') && DEAD_CSS.includes('--vscode-statusBarItem-warningForeground') && !/error/i.test(DEAD_CSS) && !/:\s*#[0-9a-f]{3,8}\b/i.test(DEAD_CSS));
  const tab = bgTasksHtml();
  check('color: the Probably dead badge and the heading use the warning token', /\.chip\.dead\{color:var\(--vscode-editorWarning-foreground\)/.test(tab) && /#focustext\{[^}]*editorWarning-foreground/.test(tab));
  deliver({ type: 'deadTasks', total: 1, sessions: {}, scope: 'demo' });
  check('sidebar: one task reads in the singular', els.get('deadt').textContent === '1 dead or probably dead task in demo');
  deliver({ type: 'deadTasks', total: 0, sessions: {} });
  check('sidebar: at zero the button and the row counts go away', wrap.hidden === true && !list.innerHTML.includes('class="dtc"'));
  H.errors.forEach((e) => failures.push('sidebar: ' + e));
}

async function main() {
  parserChecks();
  const tmp = fs.mkdtempSync(path.join(process.env.CCS_TMP || os.tmpdir(), 'ccs-bgtasks-'));
  try { pageChecks(await scannerChecks(tmp)); }
  finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  await feedChecks();
  await hostChecks();
  sidebarChecks();
  if (failures.length) { console.error('check_bgtasks FAILED (' + failures.length + ')\n  - ' + failures.join('\n  - ')); process.exit(1); }
  console.log('check_bgtasks OK: start and end records, quoted records ignored, stale and orphaned labels, token attribution, incremental scan and cache, page, dead task counts, one shared worker, dismiss and restore, stop instruction, sidebar button and row counts');
}
main().catch((e) => { console.error('check_bgtasks threw: ' + (e && e.stack || e)); process.exit(1); });
