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
  // The Open session button is the one that carries the session id (the row also holds a Refresh usage button).
  const find = (e) => (e.tag === 'button' && e.dataset.id ? e : e.kids.map(find).find(Boolean));
  const button = find(els.list);
  button.listeners.click();
  check('page: Open session posts the chat id and shows it', posted.at(-1).type === 'open' && posted.at(-1).id === SID && button.disabled === true);
  // Identifiers: shown as selectable text lines, and a Copy details action posts the task's key.
  check('ids: the row shows task id, session id, PID state, subagent id and output path', ['Task id: abusy', 'Session id: ' + SID, 'Session PID: 4242 (running, start time not verified)', 'Subagent id: abusy', 'Agent log: '].every((t) => text.includes(t)));
  check('ids: a shell says its own OS PID is unknown, and an exited session PID reads "no longer running"', text.includes('Shell OS PID: unknown') && text.includes('Output file: ' + outPath('boldshell')) && text.includes('Session PID: 4242 (running, but it started after this task'));
  const T = JSON.parse(JSON.stringify(require(path.join(OUT, 'stringsBgTasks.js')).BG_TASK_STRINGS)), fill = require(path.join(OUT, 'l10nTable.js')).msgFill, ids = require(path.join(OUT, 'bgTaskIds.js')).idLines;
  const base = { id: 't1', kind: 'agent', session: SID, pid: 0, pidState: 'none', pidIdentity: 'none', process: 'dead', startedAt: 0, recordedStartAt: 0, actualStartAt: 0, procStartAt: 0, outMissing: false, agentId: 't1', ownerId: '', outFile: '', transcript: '' };
  check('ids: an exited session PID reads "no longer running"; none known is said, not invented', ids({ ...base, pid: 99, pidState: 'exited' }, T, fill).includes('Session PID: 99 (no longer running)') && ids(base, T, fill).includes('Session PID: not recorded (no session file names one)'));
  check('ids: only a shell mentions its own unknown OS PID; an agent shows its subagent id', !ids(base, T, fill).some((l) => l.includes('Shell OS PID')) && ids(base, T, fill).includes('Subagent id: t1') && ids({ ...base, kind: 'shell', agentId: '' }, T, fill).includes(T.idsShellPidNone));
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
  // Kill: only a task with exactly one verified process offers it; the others say why, and agents say they cannot be killed from outside.
  result([{ ...running, kill: { state: 'ready', pids: [200] } }]);
  const killBtn = press('Kill task');
  check('page: a shell with one verified process offers Kill, which posts the task key and disables itself', posted.at(-1).type === 'kill' && posted.at(-1).key === 'k3' && killBtn.disabled === true && killBtn.className === 'warn');
  win.message({ data: { type: 'killDone', key: 'k3' } });
  result([{ ...running, kill: { state: 'notShell', pids: [] } }]);
  check('page: an agent says it cannot be killed from outside and keeps Copy stop instruction', !buttons(els.list).some((x) => x.textContent === 'Kill task') && els.list.textContent.includes('cannot be killed from here') && buttons(els.list).some((x) => x.textContent === 'Copy stop instruction'));
  result([{ ...running, kill: { state: 'ambiguous', pids: [1, 2] } }]);
  check('page: two matching processes: no Kill button, the reason names the count', !buttons(els.list).some((x) => x.textContent === 'Kill task') && els.list.textContent.includes('2 different processes match'));
  result([{ ...dead, deadness: 'dead', why: 'earlier', kill: { state: 'ready', pids: [200] }, process: 'earlier' }]);
  check('page: a dead task shows Dead with its reason, and no Kill button', els.list.textContent.includes('Dead') && !buttons(els.list).some((x) => x.textContent === 'Kill task'));
  check('page: the Kill button uses the warning tokens, not the error ones', /button\.warn\{[^}]*statusBarItem-warningBackground/.test(bgTasksHtml()) && !/button\.warn\{[^}]*error/i.test(bgTasksHtml()));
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

    // Bulk dismiss asks first (modal, like the bulk archive); the stand-in answers nothing, which is Cancel.
    const before = state['saropaChats.dismissedBgTasks'].join();
    await onMessage({ type: 'dismiss', keys: ['a:1', 'b:1'] });
    check('host: dismissing several tasks asks first, and Cancel dismisses nothing', state['saropaChats.dismissedBgTasks'].join() === before && toPage.at(-1).type === 'result');
    await onMessage({ type: 'kill', key: 'a:1' });
    check('host: a task without a kill target is refused with a message, and the button is put back', shown.at(-1).includes('no longer has a kill target') && toPage.at(-1).type === 'killDone');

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
    check('usage: Copy details also carries the usage lines, with the reason when nothing can be read', clipboard.includes('Session process: usage unavailable.') && clipboard.includes('Task: '));
    // On demand only: nothing so far (scans, refresh, stop, copy) posted a usage state; the request posts "sampling", then the result.
    check('usage: no usage message was sent unasked by scans, refreshes or other actions', !toPage.some((m) => m.type === 'usageState'));
    await onMessage({ type: 'usage', key: 'a:1' });
    const us = toPage.filter((m) => m.type === 'usageState');
    check('usage: a request answers "sampling" and then the result, for that task only', us.length === 2 && us[0].state === 'sampling' && us[1].state === 'done' && us[1].key === 'a:1' && us[1].view.sessionWhy.length > 0);
    await onMessage({ type: 'usage', key: 'nope' });
    check('usage: a task that is not in the list is a visible failure, not silence', toPage.at(-1).type === 'usageState' && toPage.at(-1).state === 'failed' && toPage.at(-1).message.includes('no longer in the list'));
    await onMessage({ type: 'usage', key: 7 });
    check('usage: a request without a text key is ignored', toPage.filter((m) => m.type === 'usageState').length === 4);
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


// ---------------------------------------------------------------------------------------------------------------------
// Liveness against the real process list, and the kill target. Everything here uses stand-ins: no process is read from
// the machine and none is ended. The scenarios mirror the reported case: a task launched days ago, a session file whose
// PID is alive today in a process that started after the task.

const { filetimeToMs, parseSnapshot, takeSnapshot, descendants, identityOf } = require(path.join(OUT, 'procInfo.js'));
const { findTarget, killConfirmed, killArgs, queryOf } = require(path.join(OUT, 'bgTaskKill.js'));
const toFiletime = (ms) => String((BigInt(ms) + 11644473600000n) * 10000n);
const proc = (pid, ppid, name, cmd, startMs) => ({ pid, ppid, name, cmd, startMs });
const snapOf = (...ps) => new Map(ps.map((p) => [p.pid, p]));

function procInfoChecks() {
  // The value from the user's real session file: procStart 134414925469852871 is 1797018946985 ms (the file's startedAt is 1797018947634).
  check('procinfo: a FILETIME procStart converts to Unix ms', filetimeToMs('134414925469852871') === 1797018946985);
  check('procinfo: anything that is not a plausible FILETIME is not a time', filetimeToMs('abc') === undefined && filetimeToMs('12') === undefined && filetimeToMs(undefined) === undefined);
  check('procinfo: the process list is read from the script output, one process or many', parseSnapshot('{"p":4,"pp":0,"n":"a","c":"x","s":"0"}')?.size === 1 && parseSnapshot('[{"p":4,"pp":0,"n":"a","c":"x","s":"0"},{"p":5,"pp":4,"n":"b","c":null,"s":"0"}]')?.size === 2 && parseSnapshot('nonsense') === undefined && parseSnapshot('[]') === undefined);
  const ran = [];
  return Promise.all([takeSnapshot(async (f, a) => { ran.push(f); return '[]'; }, 'linux'), takeSnapshot(async (f, a) => { ran.push([f, ...a]); return '[{"p":9,"pp":1,"n":"claude.exe","c":"c","s":"' + toFiletime(1797018946985) + '"}]'; }, 'win32'), takeSnapshot(async () => { throw new Error('boom'); }, 'win32')]).then(([off, win, bad]) => {
    check('procinfo: off Windows nothing is read, and a failed read means unavailable (never dead)', off === undefined && bad === undefined && ran.length === 1);
    check('procinfo: the Windows read runs PowerShell without a shell and parses the start time', ran[0][0] === 'powershell.exe' && win?.get(9)?.startMs === 1797018946985);
    const s = snapOf(proc(10, 1, 'claude.exe', '', 1000000), proc(11, 10, 'bash.exe', '', 1100000), proc(12, 11, 'sleep', '', 1200000), proc(13, 12, 'tail', '', 1300000));
    check('procinfo: descendants walk the parent chain, nearest first, never including the root', descendants(s, 10).map((p) => p.pid).join() === '11,12,13');
    const cyc = snapOf(proc(10, 12, 'a', '', 1), proc(11, 10, 'b', '', 2), proc(12, 11, 'c', '', 3));
    check('procinfo: a parent cycle ends instead of looping', descendants(cyc, 10).length <= 2);
    // PID reuse: process 11's parent PID 10 now belongs to a process that started LATER than 11, so it is not really its parent.
    const reuse = snapOf(proc(10, 1, 'claude.exe', '', 9000000), proc(11, 10, 'bash.exe', '', 1100000));
    check('procinfo: a child older than its recorded parent is not below it (PID reuse)', descendants(reuse, 10).length === 0);
    check('procinfo: identity says verified, reused, gone or unverified', identityOf(s, 10, 1000000).identity === 'verified' && identityOf(s, 10, 5000000).identity === 'reused' && identityOf(s, 99, 1).identity === 'gone' && identityOf(undefined, 10, 1).identity === 'unverified' && identityOf(s, 10, undefined).identity === 'unverified');
  });
}

async function liveChecks(tmp) {
  const root = path.join(tmp, 'p2'), proj = path.join(root, 'd--work-live'), sessions = path.join(tmp, 's2');
  fs.mkdirSync(proj, { recursive: true });
  fs.mkdirSync(sessions);
  const S = (n) => '00000000-0000-4000-8000-00000000010' + n;
  const DAY = 24 * HOUR;
  const procAt = NOW - 2 * HOUR;
  const CMD = 'node server.js --port 4040';
  const file = (sid, rows) => fs.writeFileSync(path.join(proj, sid + '.jsonl'), lines([{ type: 'user', timestamp: iso(NOW - 9 * DAY), cwd: 'd:\\work\\live', message: { content: 'hi' } }, ...rows]));
  const sh = (at, id, cmd, sid) => call(at, 'Bash', { command: cmd, run_in_background: true }, 'Command running in background with ID: ' + id + '. Output is being written to: ' + outPath(id, sid), { backgroundTaskId: id, backgroundOutputPath: outPath(id, sid) });
  const session = (pid, sid, start, procStart) => fs.writeFileSync(path.join(sessions, pid + '.json'), JSON.stringify({ pid, sessionId: sid, startedAt: start, ...(procStart ? { procStart: toFiletime(procStart) } : {}) }));
  const scan = async (snap, alivePids, at) => Object.fromEntries((await new BgTaskScanner({ root, sessions }, (pid) => alivePids.includes(pid), async () => snap).scan(undefined, at)).rows.map((x) => [x.id, x]));

  // 1. The reported case: launched 8 days ago; the PID is alive, its start time matches the session file, but it started 2 hours ago.
  file(S(1), sh(NOW - 8 * DAY, 'bold', CMD, S(1)));
  session(15600, S(1), procAt, procAt);
  let r = await scan(snapOf(proc(15600, 1, 'claude.exe', 'claude', procAt)), [15600]);
  let t = r.bold;
  check('live: a task launched before its live, verified process started is dead, with the reason', t.process === 'earlier' && t.deadness === 'dead' && t.why === 'earlier' && t.dead === true && t.pidIdentity === 'verified' && t.pidState === 'running');
  check('live: both times are kept as evidence, and the missing output file is flagged', t.startedAt === NOW - 8 * DAY && t.procStartAt === procAt && t.recordedStartAt === procAt && t.outMissing === true && t.outFile === outPath('bold', S(1)));
  const T = require(path.join(OUT, 'stringsBgTasks.js')).BG_TASK_STRINGS, fill = require(path.join(OUT, 'l10nTable.js')).msgFill, ids = require(path.join(OUT, 'bgTaskIds.js')).idLines;
  const lines1 = ids(t, T, fill);
  check('live: Details shows the launch time against the process start, and says the PID did not launch it', lines1.some((l) => l.startsWith('Task launched ') && l.includes(new Date(NOW - 8 * DAY).toLocaleString()) && l.includes(new Date(procAt).toLocaleString()) && l.includes('orphaned')) && lines1.some((l) => l.includes('Session PID: 15600 (running, but it started after this task')) && lines1.some((l) => l.includes('(missing on disk)')));
  check('live: a dead task has no kill target', t.kill.state === 'notVerified' && !t.killTarget);

  // 2. PID reuse: the session file recorded another start time than the process holding the PID has now (a restart in between).
  file(S(2), sh(NOW - 5 * HOUR, 'breuse', CMD, S(2)));
  session(15601, S(2), NOW - 6 * HOUR, NOW - 6 * HOUR);
  r = await scan(snapOf(proc(15601, 1, 'chrome.exe', 'chrome', procAt)), [15601]);
  t = r.breuse;
  check('live: a PID now held by a different process is dead (PID reuse), and says so', t.pidState === 'reused' && t.why === 'reused' && t.deadness === 'dead' && t.process === 'dead' && t.actualStartAt === procAt && t.recordedStartAt === NOW - 6 * HOUR);
  check('live: the reuse line names both start times', ids(t, T, fill).some((l) => l.includes('now a different process') && l.includes(new Date(procAt).toLocaleString()) && l.includes(new Date(NOW - 6 * HOUR).toLocaleString())));

  // 3. A PID that no longer exists is dead with evidence; no session file at all is only probably dead.
  file(S(3), sh(NOW - 5 * HOUR, 'bgone', CMD, S(3)));
  session(15602, S(3), NOW - 6 * HOUR, NOW - 6 * HOUR);
  r = await scan(snapOf(proc(1, 0, 'x', '', 1)), []);
  check('live: an exited process makes the task dead; with no session file it is only probably dead', r.bgone.deadness === 'dead' && r.bgone.why === 'exited' && (await scan(snapOf(proc(1, 0, 'x', '', 1)), [], NOW)).bgone.pidState === 'exited');
  fs.rmSync(path.join(sessions, '15602.json'));
  r = await scan(undefined, []);
  check('live: no session file for the chat: probably dead, not dead', r.bgone.deadness === 'probably' && r.bgone.why === 'noFile');

  // 4. A genuinely live shell: owner verified, task launched after it, one process tree carries its command.
  const launch = NOW - HOUR;
  file(S(4), sh(launch, 'blive', CMD, S(4)));
  session(15603, S(4), procAt, procAt);
  const live = snapOf(proc(15603, 1, 'claude.exe', 'claude', procAt), proc(200, 15603, 'bash.exe', 'bash -c "eval \'' + CMD + '\'"', launch - 800), proc(201, 200, 'node.exe', CMD, launch - 700), proc(300, 15603, 'bash.exe', 'bash -c "ls"', launch - 500));
  r = await scan(live, [15603]);
  t = r.blive;
  check('live: a task of a verified, earlier-started process is alive and not dead', t.process === 'alive' && t.pidIdentity === 'verified' && t.dead === false && t.deadness === '');
  check('live: exactly one process tree matches: its root is the target, the child rides along', t.kill.state === 'ready' && t.killTarget.pid === 200 && t.kill.pids.join() === '200,201' && t.killTarget.name === 'bash.exe');
  check('live: Details names the process found below the session', ids(t, T, fill).some((l) => l.includes('Shell OS PID: 200 (bash.exe)')));
  // A silent task whose process is found is still alive: finding the process is proof, so stale does not flag it dead.
  r = await scan(live, [15603], NOW + 8 * HOUR);
  check('live: a stale task whose process is found is not called dead', r.blive.stale === true && r.blive.dead === false && r.blive.kill.state === 'ready');
  // The same task with no process list (not Windows, or the read failed): alive as before, never killable.
  r = await scan(undefined, [15603]);
  check('live: without a process list the PID is trusted but unverified, and nothing can be killed', r.blive.process === 'alive' && r.blive.pidIdentity === 'unverified' && r.blive.kill.state === 'noSnapshot' && r.blive.dead === false);

  // 5. The matcher's refusals.
  const q = (o = {}) => ({ kind: 'shell', pid: 15603, recordedStartMs: procAt, verified: true, alive: true, cmd: CMD, startedAt: launch, ...o });
  const refuse = (what, snap, state, qo) => check('kill: ' + what, findTarget(snap, q(qo)).info.state === state);
  refuse('two unrelated trees with the command are ambiguous', snapOf(...live.values(), proc(400, 15603, 'bash.exe', CMD, launch + 5000)), 'ambiguous');
  refuse('no matching process: no target', snapOf(proc(15603, 1, 'claude.exe', '', procAt), proc(300, 15603, 'bash.exe', 'ls -la', launch)), 'noMatch');
  refuse('a match that started long before the launch is not the task', snapOf(proc(15603, 1, 'claude.exe', '', procAt), proc(200, 15603, 'bash.exe', CMD, launch - HOUR)), 'noMatch');
  refuse('a match outside the session process tree is never a target', snapOf(proc(15603, 1, 'claude.exe', '', procAt), proc(500, 1, 'bash.exe', CMD, launch)), 'noMatch');
  refuse('a command too short to be evidence is refused', live, 'noCommand', { cmd: 'ls' });
  refuse('an agent, monitor or job cannot be killed from outside', live, 'notShell', { kind: 'agent' });
  refuse('an unverified or dead owner means no target', live, 'notVerified', { verified: false });
  refuse('a session whose PID now holds another process means no target', snapOf(...live.values()), 'notVerified', { recordedStartMs: procAt - HOUR });
  refuse('no process list means no target', undefined, 'noSnapshot');
  // Quoting: the shell re-quotes the command, so quotes, spaces and backslashes are ignored when comparing.
  check('kill: re-quoted command text still matches', findTarget(snapOf(proc(15603, 1, 'claude.exe', '', procAt), proc(200, 15603, 'bash.exe', 'bash -c "node  server.js --port \'4040\'"', launch)), q()).info.state === 'ready');
  check('kill: the Claude process itself is never in the target list', !findTarget(live, q()).matched.some((p) => p.pid === 15603) && findTarget(live, q()).root.pid !== 15603);
  check('kill: the kill command is taskkill on one PID with its tree, forced, no shell syntax', killArgs(200).join(' ') === '/PID 200 /T /F' && killArgs(200.9).join(' ') === '/PID 200 /T /F');
  check('kill: the query of a scanned row is built from the same facts', queryOf({ ...r.blive, process: 'alive', pidIdentity: 'verified' }).verified === true && queryOf({ ...r.blive, process: 'earlier', pidIdentity: 'verified' }).alive === false);

  // 6. The kill itself, against stand-ins. The runner records what it would run; nothing real is ended.
  const kq = q();
  const gone = snapOf(proc(15603, 1, 'claude.exe', 'claude', procAt));
  const calls = [];
  let snaps = [live, gone];
  const deps = (list) => { snaps = list.slice(); return { run: async (f, a) => { calls.push([f, ...a]); return ''; }, snapshot: async () => (snaps.length > 1 ? snaps.shift() : snaps[0]), wait: async () => {} }; };
  let res = await killConfirmed(kq, { pid: 200, startMs: launch - 800 }, deps([live, gone]));
  check('kill: a confirmed tree is ended with taskkill /PID n /T /F, then checked gone', res.ok === true && calls.length === 1 && calls[0].join(' ') === 'taskkill /PID 200 /T /F');
  calls.length = 0;
  res = await killConfirmed(kq, { pid: 200, startMs: launch - 800 }, deps([live, live, live, live, live]));
  check('kill: a process that survives the command is reported as still running', res.ok === false && res.reason === 'stillRunning');
  calls.length = 0;
  res = await killConfirmed(kq, { pid: 200, startMs: launch - 9999 }, deps([live]));
  check('kill: a process whose start time differs from the confirmed one is not killed', res.ok === false && res.reason === 'changed' && calls.length === 0);
  res = await killConfirmed(kq, { pid: 15603, startMs: procAt }, deps([live]));
  check('kill: the Claude process itself is never killed, even if asked for by PID', res.ok === false && calls.length === 0);
  res = await killConfirmed(kq, { pid: 200, startMs: launch - 800 }, deps([snapOf(...live.values(), proc(400, 15603, 'bash.exe', CMD, launch + 5000))]));
  check('kill: a second match appearing after the confirmation cancels the kill', res.ok === false && res.reason === 'changed' && calls.length === 0);
  res = await killConfirmed(kq, { pid: 200, startMs: launch - 800 }, { run: async () => { throw new Error('Access is denied'); }, snapshot: async () => live, wait: async () => {} });
  check('kill: a failing taskkill is a failure with its reason', res.ok === false && res.reason === 'failed' && res.detail.includes('Access is denied'));
  res = await killConfirmed(kq, { pid: 200, startMs: launch - 800 }, { run: async () => '', snapshot: async () => undefined });
  check('kill: no process list means nothing is killed', res.ok === false && res.reason === 'noSnapshot');
}

// CPU, RAM and network usage of a task: parsing, the CPU delta math, unavailable states, the words, the page and the
// on-demand (never polled) behavior. Every reading comes from stand-in data: no real process is read or touched.
async function usageChecks() {
  const U = require(path.join(OUT, 'procUsage.js')), P = require(path.join(OUT, 'bgTaskUsage.js')), L = require(path.join(OUT, 'bgTaskUsageLines.js'));
  const T = JSON.parse(JSON.stringify(require(path.join(OUT, 'stringsBgTasks.js')).BG_TASK_STRINGS)), fill = require(path.join(OUT, 'l10nTable.js')).msgFill;
  const ft = (ms) => String((BigInt(ms) + 11644473600000n) * 10000n); // Unix ms to the FILETIME text the script prints
  const T0 = Date.UTC(2026, 5, 1, 12, 0, 0);
  const rawProc = (p, pp, n, startMs, k0, u0, k1, u1, ws = 1048576, pv = 524288, th = 4) => ({ p, pp, n, s: ft(startMs), k0, u0, k1, u1, ws, pv, th });

  // CPU math: change in kernel+user ticks (100 ns) over the real elapsed time, of one core.
  check('usage: 500 ms of CPU in a 1000 ms window is 50.0% of one core', U.cpuPercent(1000000, 1000000, 3500000, 3500000, 1000) === 50);
  check('usage: two cores fully busy read 200.0%, so the value can pass 100', U.cpuPercent(0, 0, 10000000, 10000000, 1000) === 200);
  check('usage: an idle process is 0.0%', U.cpuPercent(5, 5, 5, 5, 600) === 0);
  check('usage: a process gone at the second reading has no CPU percent, not zero', U.cpuPercent(5, 5, -1, -1, 600) === undefined);
  check('usage: counters that went backwards or no elapsed time give no number', U.cpuPercent(9, 9, 1, 1, 600) === undefined && U.cpuPercent(1, 1, 5, 5, 0) === undefined);

  // The script: integer PIDs only (nothing else can enter it), read-only cmdlets only, bounded.
  const sc = U.usageScript(100, 200);
  check('usage: the script carries both PIDs and reads two samples with a pause', sc.includes('$owner=100') && sc.includes('$root=200') && sc.includes('Start-Sleep') && (sc.match(/Get-CimInstance Win32_Process/g) || []).length === 2);
  check('usage: a PID that is not a plain integer becomes 0 and no text reaches the script', U.usageScript('1;calc', 2.5).includes('$owner=0;$root=0') && !U.usageScript('1;calc', 2.5).includes('calc') && U.usageScript(NaN, -4).includes('$owner=0;$root=0'));
  check('usage: the script only reads (no kill, set, remove or invoke) and needs no elevation', !/Stop-Process|Remove-|Set-|Invoke-|taskkill|Start-Process|RunAs/i.test(sc) && sc.includes('Get-NetTCPConnection') && sc.includes('Get-NetUDPEndpoint'));
  check('usage: the script bounds the tree and the connection lists', sc.includes('-lt ' + U.MAX_TREE_PROCS) && sc.includes('-First ' + U.MAX_CONNS));

  // Parsing.
  check('usage parse: garbage, a missing elapsed time and non-objects are rejected', U.parseUsage('nope') === undefined && U.parseUsage('{"procs":[]}') === undefined && U.parseUsage('[1]') === undefined && U.parseUsage('null') === undefined);
  const one = U.parseUsage(JSON.stringify({ ms: 600, cores: 8, ne: '', procs: rawProc(10, 1, 'a.exe', T0, 0, 0, 0, 0), tcp: { p: 10, st: 'Established', la: '10.0.0.2', lp: 5000, ra: '1.2.3.4', rp: 443 }, udp: [] }));
  check('usage parse: a single item printed as a bare object is read as a one-item list', one.procs.length === 1 && one.tcp.length === 1 && one.tcp[0].rp === 443 && one.cores === 8);
  check('usage parse: missing fields become zero or empty, never NaN', U.parseUsage('{"ms":600,"procs":[{"p":5}]}').procs[0].ws === 0 && U.parseUsage('{"ms":600,"procs":[{"p":5}]}').cores === 1);

  // The view: session, task tree, connections.
  const OWN = 100, ROOT = 200, KID = 201, OLD = 202;
  const raw = U.parseUsage(JSON.stringify({ ms: 1000, cores: 4, ne: '', procs: [
    rawProc(OWN, 1, 'claude.exe', T0, 0, 0, 2000000, 1000000, 300 * 1048576, 200 * 1048576, 40),
    rawProc(ROOT, OWN, 'bash.exe', T0 + 5000, 0, 0, 1000000, 1000000, 8 * 1048576, 4 * 1048576, 3),
    rawProc(KID, ROOT, 'node.exe', T0 + 6000, 0, 0, 5000000, 5000000, 90 * 1048576, 60 * 1048576, 12),
    rawProc(OLD, ROOT, 'old.exe', T0 - 60000, 0, 0, 0, 0), // started before its "parent": a reused PID link, not a child
  ], tcp: [
    { p: KID, st: 'Established', la: '10.0.0.2', lp: 50000, ra: '93.184.216.34', rp: 443 }, { p: KID, st: 'Listen', la: '127.0.0.1', lp: 4040, ra: '0.0.0.0', rp: 0 },
    { p: OWN, st: 'Established', la: '10.0.0.2', lp: 50001, ra: '160.79.104.10', rp: 443 }, { p: OWN, st: 'Established', la: '10.0.0.2', lp: 50002, ra: '160.79.104.10', rp: 443 }, { p: OWN, st: 'Established', la: '10.0.0.2', lp: 50003, ra: '34.1.1.1', rp: 443 },
  ], udp: [{ p: KID, la: '0.0.0.0', lp: 5353 }, { p: OWN, la: '0.0.0.0', lp: 5355 }] }));
  const req = { ownerPid: OWN, ownerStartMs: T0, rootPid: ROOT, rootStartMs: T0 + 5000 };
  const v = U.buildView(raw, req, T0 + 9999, '', '');
  check('usage view: the session process gets CPU (30.0% of one core over 1 s), RAM and threads', v.session.proc.cpuPct === 30 && v.session.proc.workingSet === 300 * 1048576 && v.session.proc.threads === 40 && v.windowMs === 1000 && v.cores === 4);
  check('usage view: the task tree is the root and its real children; a process older than its parent is left out', v.task.procs.map((p) => p.pid).join() === ROOT + ',' + KID && !v.task.procs.some((p) => p.pid === OWN || p.pid === OLD));
  check('usage view: tree totals add CPU (20.0 + 100.0 -> 120.0), RAM and threads', v.task.totals.cpuPct === 120 && v.task.totals.workingSet === 98 * 1048576 && v.task.totals.threads === 15 && v.task.totals.cpuTimeMs === 1200);
  check('usage view: connections are matched by PID across the tree, the session connections are summarized', v.task.tcp.length === 2 && v.task.udp.length === 1 && v.task.tcp[0].pid === KID && v.session.tcpCount === 3 && v.session.udpCount === 1 && v.session.hosts.join() === '160.79.104.10,34.1.1.1' && v.session.hostsMore === 0);
  const hostsMany = U.buildView({ ...raw, tcp: Array.from({ length: 12 }, (_, i) => ({ p: OWN, st: 'Established', la: 'a', lp: i, ra: '8.8.8.' + i, rp: 443 })) }, req, 0, '', '');
  check('usage view: the session names at most ' + U.MAX_HOSTS + ' remote hosts and counts the rest', hostsMany.session.hosts.length === U.MAX_HOSTS && hostsMany.session.hostsMore === 4);
  check('usage view: a cut connection list is flagged', U.buildView({ ...raw, tcp: Array.from({ length: U.MAX_CONNS }, () => ({ p: KID, st: 'x', la: 'a', lp: 1, ra: 'b', rp: 2 })) }, req, 0, '', '').task.truncated === true);
  // Identity: a PID now held by another process is never given numbers.
  const swapped = U.buildView(raw, { ...req, rootStartMs: T0 + 99999, ownerStartMs: T0 + 99999 }, 0, '', '');
  check('usage view: a root whose start time differs is "changed", a session whose start differs is "reused": no numbers', !swapped.task && swapped.taskWhy === 'changed' && !swapped.session && swapped.sessionWhy === 'reused');
  const vanished = U.buildView({ ...raw, procs: [] }, req, 0, '', '');
  check('usage view: processes missing from the reading are "gone"', vanished.taskWhy === 'gone' && vanished.sessionWhy === 'gone' && !vanished.task && !vanished.session);
  const ended = U.buildView({ ...raw, procs: raw.procs.map((p) => (p.p === KID ? { ...p, k1: -1, u1: -1 } : p)) }, req, 0, '', '');
  check('usage view: a process that ended mid-sample has no CPU percent and the total counts only the measured ones', ended.task.procs.find((p) => p.pid === KID).cpuPct === undefined && ended.task.totals.cpuPct === 20);
  check('usage view: a connection read failure keeps CPU and RAM and records the error', U.buildView({ ...raw, ne: 'Access denied' }, req, 0, '', '').netError === 'Access denied' && U.buildView({ ...raw, ne: 'Access denied' }, req, 0, '', '').task.totals.workingSet > 0);

  // The plan: what is sampled for each kind of row, and why a part is not.
  const alive = { kind: 'shell', process: 'alive', pid: OWN, pidState: 'running', pidIdentity: 'verified', recordedStartAt: T0, kill: { state: 'ready' }, killTarget: { pid: ROOT, startMs: T0 + 5000 } };
  const pl = P.planUsage(alive);
  check('usage plan: a matched shell samples its tree root and its verified session', pl.req.rootPid === ROOT && pl.req.rootStartMs === T0 + 5000 && pl.req.ownerPid === OWN && pl.taskWhy === '' && pl.sessionWhy === '' && P.needsSample(pl));
  check('usage plan: an unmatched shell shows the Kill reason and samples only the session', ['noMatch', 'ambiguous', 'noCommand', 'noSnapshot'].every((st) => { const x = P.planUsage({ ...alive, kill: { state: st }, killTarget: undefined }); return x.req.rootPid === 0 && x.taskWhy === st && x.req.ownerPid === OWN; }));
  check('usage plan: an agent, monitor or job is labelled shared and samples the session', ['agent', 'monitor', 'cron'].every((k) => { const x = P.planUsage({ ...alive, kind: k, kill: { state: 'notShell' } }); return x.taskWhy === 'shared' && x.req.rootPid === 0 && x.req.ownerPid === OWN; }));
  const unverified = P.planUsage({ ...alive, pidIdentity: 'unverified', kill: { state: 'notVerified' }, killTarget: undefined });
  check('usage plan: an unverified session is not sampled and nothing starts', unverified.req.ownerPid === 0 && unverified.req.rootPid === 0 && unverified.sessionWhy === 'notVerified' && unverified.taskWhy === 'notVerified' && !P.needsSample(unverified));
  check('usage plan: an exited or taken-over session PID is named as such', P.planUsage({ ...alive, process: 'dead', pidState: 'exited', pidIdentity: 'gone', kill: { state: 'notVerified' } }).sessionWhy === 'gone' && P.planUsage({ ...alive, process: 'dead', pidState: 'reused', pidIdentity: 'reused', kill: { state: 'notVerified' } }).sessionWhy === 'reused');
  check('usage plan: a ready state without a verified session or target is never sampled for the task', P.planUsage({ ...alive, killTarget: undefined }).req.rootPid === 0 && P.planUsage({ ...alive, process: 'earlier' }).req.rootPid === 0);

  // Sampling: one bounded PowerShell run, failures reported, never thrown.
  const calls = [];
  const good = JSON.stringify({ ms: 1000, cores: 4, ne: '', procs: raw.procs.map((p) => ({ ...p })), tcp: [], udp: [] });
  let r = await U.sampleUsage(req, '', '', async (f, a) => { calls.push([f, a]); return good; }, 'win32', () => 42);
  check('usage sample: exactly one powershell run with no profile and the script text', r.ok && r.view.at === 42 && calls.length === 1 && calls[0][0] === 'powershell.exe' && calls[0][1].includes('-NoProfile') && calls[0][1].includes('-NonInteractive') && calls[0][1].at(-1).includes('$owner=' + OWN));
  r = await U.sampleUsage(req, '', '', async () => { calls.push(1); return good; }, 'linux');
  check('usage sample: another platform is a visible failure and starts nothing', !r.ok && r.reason === 'platform' && calls.length === 1);
  r = await U.sampleUsage(req, '', '', async () => { throw new Error('timed out'); }, 'win32');
  check('usage sample: a failing run is a failure with its reason, not a throw', !r.ok && r.reason === 'error' && r.detail.includes('timed out'));
  r = await U.sampleUsage(req, '', '', async () => 'garbage', 'win32');
  check('usage sample: unreadable output is a failure, not zeros', !r.ok && r.reason === 'parse');
  const sv = U.staticView('noMatch', 'notVerified', 7);
  check('usage: a task with nothing to read gets a static view with no numbers', !sv.task && !sv.session && sv.taskWhy === 'noMatch' && sv.at === 7 && sv.windowMs === 0);

  // The words: shown in Details, copied, and put into the Kill dialog.
  const lines = (u) => L.usageLines(u, T, fill);
  const done = lines({ state: 'done', view: v }).join('\n');
  check('usage text: CPU shows percent of one core, of the machine and the cumulative time', done.includes('CPU: 120.0% of one core (30.0% of the machine, 4 logical processors); CPU time since start 0:00:01.2'));
  check('usage text: RAM, threads, a per-process line and the connection lines are shown', done.includes('RAM: working set 98.0 MB, private 64.0 MB; threads: 15') && done.includes('node.exe (PID 201): CPU 100.0%') && done.includes('TCP Established 10.0.0.2:50000 -> 93.184.216.34:443 (PID 201)') && done.includes('UDP 0.0.0.0:5353 (PID 201)') && done.includes('2 TCP, 1 UDP'));
  check('usage text: the session shows CPU, RAM and a count with its remote hosts', done.includes('Session process claude.exe (PID 100)') && done.includes('3 TCP, 1 UDP endpoints, 2 remote hosts') && done.includes('Remote hosts: 160.79.104.10, 34.1.1.1'));
  check('usage text: the byte count limit is said once, plainly, and no byte counts appear', (done.match(/Byte counts sent and received are unavailable without administrator rights\./g) || []).length === 1 && !/bytes (sent|received)/i.test(done.replace('Byte counts sent and received', '')));
  const none = lines({ state: 'done', view: U.staticView('noMatch', 'notVerified', 0) }).join('\n');
  check('usage text: no process matched says so with the reason and shows no numbers', none.includes('Task: no process matched: usage unavailable.') && none.includes('No running process below the session process matches this task.') && none.includes('Session process: usage unavailable.') && !/%|MB|KB/.test(none) && !none.includes('Byte counts'));
  const shared = lines({ state: 'done', view: { ...v, task: undefined, taskWhy: 'shared' } }).join('\n');
  check('usage text: an agent shows the session numbers labelled as shared by the whole session', shared.includes('shared by the whole session') && shared.includes('shared by every task and agent of the session') && shared.includes('CPU: 30.0% of one core'));
  check('usage text: sampling and failure are visible lines', lines({ state: 'sampling' }).join() === 'Sampling usage…' && lines({ state: 'failed', message: 'boom' }).join() === 'Usage could not be sampled: boom');
  check('usage text: a connection read failure is said, not shown as "none"', lines({ state: 'done', view: { ...v, netError: 'denied' } }).join('\n').includes('Network connections: unavailable (denied)') && !lines({ state: 'done', view: { ...v, netError: 'denied' } }).join('\n').includes('none open'));
  const idle = lines({ state: 'done', view: { ...v, task: { ...v.task, tcp: [], udp: [] }, session: { ...v.session, tcpCount: 0, udpCount: 0 } } }).join('\n');
  check('usage text: no open connections reads "none open"', idle.includes('Network connections: none open'));
  const ended2 = lines({ state: 'done', view: ended }).join('\n');
  check('usage text: a process that ended mid-sample says its CPU is unavailable', ended2.includes('(PID 201): CPU n/a'));
  const big = { ...v, task: { ...v.task, procs: Array.from({ length: 20 }, (_, i) => ({ ...v.task.procs[0], pid: 300 + i })), tcp: Array.from({ length: 30 }, (_, i) => ({ state: 'Established', laddr: 'a', lport: i, raddr: 'b', rport: 1, pid: 1 })), udp: [] } };
  check('usage text: long lists are cut with a "more" line', lines({ state: 'done', view: big }).join('\n').includes('… and 12 more') && lines({ state: 'done', view: big }).join('\n').includes('… and 18 more'));

  // Page: a stand-in document that can find elements by their data attributes.
  const all = [];
  const mk = (tag) => { const e = { tag, kids: [], dataset: {}, listeners: {}, checked: false, own: '', open: false, classes: new Set(),
    classList: { toggle: (c, on) => { on ? e.classes.add(c) : e.classes.delete(c); } },
    append(...k) { e.kids.push(...k); }, addEventListener(t, f) { e.listeners[t] = f; },
    get textContent() { return e.own + e.kids.map((k) => k.textContent).join('\n'); }, set textContent(x) { e.own = String(x); e.kids = []; } }; all.push(e); return e; };
  const els = {}, posted = [], win = {};
  const attr = (sel) => /^(\w+)\[data-(\w+)="([^"]*)"\]$/.exec(sel);
  const context = vm.createContext({
    document: { getElementById: (i) => (els[i] ??= mk(i)), createElement: mk, querySelectorAll: (sel) => { const m = attr(sel); return m ? all.filter((e) => e.tag === m[1] && e.dataset[m[2]] === m[3]) : []; } },
    window: { addEventListener: (t, f) => { win[t] = f; } },
    acquireVsCodeApi: () => ({ postMessage: (x) => posted.push(x), getState: () => undefined, setState: () => {} }),
  });
  vm.runInContext(/<script nonce="[^"]*">([\s\S]*?)<\/script>/.exec(require(path.join(OUT, 'bgTaskHtml.js')).bgTasksHtml())[1], context);
  const row = { id: 'bu1', kind: 'shell', session: SID, key: 'ku:1', desc: 'usage task', project: 'demo', title: 't', current: true, dismissed: false, process: 'alive', cost: 'idle', durable: false, stale: false, dead: false, startedAt: NOW - 1000, lastKnown: false, lastAt: 0, inSubagent: false, kill: { state: 'noMatch', pids: [] }, pid: OWN, pidState: 'running', pidIdentity: 'verified', recordedStartAt: 0, actualStartAt: 0, procStartAt: 0, outMissing: false, agentId: '', ownerId: '', outFile: '', transcript: '' };
  win.message({ data: { type: 'result', scope: 'demo', rows: [row], files: 1, unread: 0, at: NOW } });
  check('usage page: drawing and scanning ask for no usage by themselves (nothing is polled)', !posted.some((m) => m.type === 'usage'));
  const det = all.find((e) => e.tag === 'details');
  det.open = true; det.listeners.toggle();
  check('usage page: expanding Details asks the host once and shows "Sampling usage…"', posted.filter((m) => m.type === 'usage').length === 1 && posted.at(-1).key === 'ku:1' && all.find((e) => e.dataset.usage === 'ku:1').textContent.includes('Sampling usage…'));
  const rbtn = all.find((e) => e.dataset.refreshusage === 'ku:1');
  check('usage page: Refresh usage is disabled while sampling', rbtn.disabled === true && rbtn.textContent === 'Refresh usage');
  win.message({ data: { type: 'usageState', key: 'ku:1', state: 'done', view: U.staticView('noMatch', 'notVerified', NOW) } });
  const box = all.find((e) => e.dataset.usage === 'ku:1');
  check('usage page: the result replaces "sampling", names the reason and re-enables Refresh usage', box.textContent.includes('no process matched: usage unavailable') && !box.textContent.includes('Sampling usage') && rbtn.disabled === false);
  rbtn.listeners.click();
  check('usage page: pressing Refresh usage asks again (a second sample), still only on the press', posted.filter((m) => m.type === 'usage').length === 2 && box.textContent.includes('Sampling usage…') && rbtn.disabled === true);
  win.message({ data: { type: 'usageState', key: 'ku:1', state: 'failed', message: 'the process reader failed: timed out' } });
  check('usage page: a failure is shown in words with the warning style, and Refresh is available again', box.textContent.includes('Usage could not be sampled: the process reader failed: timed out') && box.classes.has('failed') && rbtn.disabled === false);
  det.open = false; det.listeners.toggle();
  check('usage page: collapsing Details asks for nothing', posted.filter((m) => m.type === 'usage').length === 2);
  win.message({ data: { type: 'result', scope: 'demo', rows: [row], files: 1, unread: 0, at: NOW + 30000 } });
  check('usage page: a redraw after a scan shows the last reading and does not sample again', posted.filter((m) => m.type === 'usage').length === 2 && all.filter((e) => e.dataset.usage === 'ku:1').at(-1).textContent.includes('Usage could not be sampled'));
  const html = require(path.join(OUT, 'bgTaskHtml.js')).bgTasksHtml();
  check('usage page: the styles use theme tokens only, and the page text carries no first person', /\.usage\.failed\{color:var\(--vscode-editorWarning-foreground\)\}/.test(html) && !/#[0-9a-fA-F]{3,8}\b/.test(/\.usage[^}]*\}/.exec(html)[0]) && !/\b(I|my|we|our)\b/.test(Object.entries(T).filter(([k]) => k.startsWith('use')).map(([, x]) => x).join(' ')));

  // No timer anywhere in the usage code: it runs only on a request.
  const src = ['procUsage.js', 'bgTaskUsage.js', 'bgTaskUsageLines.js'].map((f) => fs.readFileSync(path.join(OUT, f), 'utf8')).join('\n');
  check('usage: the usage modules start no timer or interval', !/setInterval|setTimeout/.test(src));
}

async function main() {
  parserChecks();
  const tmp = fs.mkdtempSync(path.join(process.env.CCS_TMP || os.tmpdir(), 'ccs-bgtasks-'));
  try { pageChecks(await scannerChecks(tmp)); await procInfoChecks(); await liveChecks(tmp); }
  finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  await feedChecks();
  await hostChecks();
  await usageChecks();
  sidebarChecks();
  if (failures.length) { console.error('check_bgtasks FAILED (' + failures.length + ')\n  - ' + failures.join('\n  - ')); process.exit(1); }
  console.log('check_bgtasks OK: start and end records, quoted records ignored, stale and orphaned labels, token attribution, incremental scan and cache, page, dead task counts, one shared worker, dismiss and restore, stop instruction, sidebar button and row counts, usage sampling (CPU delta, RAM, connections, unavailable states, on demand only)');
}
main().catch((e) => { console.error('check_bgtasks threw: ' + (e && e.stack || e)); process.exit(1); });
