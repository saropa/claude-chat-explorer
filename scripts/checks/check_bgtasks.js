// Fails the build when the Background Tasks view breaks its promises: every kind of start and end record is read from
// main and subagent logs; output that only quotes such a record is ignored; old unfinished tasks stay (marked stale);
// the process and token labels follow the data; later scans read only new bytes; and the page draws rows as text.
// Runs out/bgTaskScan.js, out/bgTaskParse.js and out/bgTaskHtml.js on temporary files.
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..', '..');
const OUT = process.env.CCS_OUT || path.join(ROOT, 'out');
const { BgTaskScanner, RECENT_MS } = require(path.join(OUT, 'bgTaskScan.js'));
const { feedLine, newFacts } = require(path.join(OUT, 'bgTaskParse.js'));
const { bgTasksHtml } = require(path.join(OUT, 'bgTaskHtml.js'));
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

  r = await scanner.scan(undefined, NOW + RECENT_MS + 60000);
  check('scan: usage older than the window stops counting', by().abusy?.cost === 'idle' && by().abusy.tokens.io === 0);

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
  const hostile = { ...rows.boldshell, desc: '<img src=x>' };
  win.message({ data: { type: 'result', rows: [rows.abusy, hostile], files: 2, unread: 0, at: NOW } });
  const text = els.list.textContent;
  check('page: draws both rows under their groups', text.includes('Using tokens now (1 task)') && text.includes('Session process gone (orphaned) (1 task)'));
  check('page: labels cost, process and age', text.includes('Burning tokens') && text.includes('Orphaned') && text.includes('Stale') && text.includes('A shell command uses no tokens itself'));
  check('page: command text stays text', text.includes('<img src=x>'));
  const find = (e) => (e.tag === 'button' ? e : e.kids.map(find).find(Boolean));
  const button = find(els.list);
  button.listeners.click();
  check('page: Open session posts the chat id and shows it', posted.at(-1).type === 'open' && posted.at(-1).id === SID && button.disabled === true);
  els.hide.checked = true;
  els.hide.listeners.change();
  check('page: orphaned rows can be hidden', !els.list.textContent.includes('<img src=x>'));
  win.message({ data: { type: 'failed', message: 'boom' } });
  check('page: a failed scan is shown', els.error.textContent.includes('boom'));
}

async function main() {
  parserChecks();
  const tmp = fs.mkdtempSync(path.join(process.env.CCS_TMP || os.tmpdir(), 'ccs-bgtasks-'));
  try { pageChecks(await scannerChecks(tmp)); }
  finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  if (failures.length) { console.error('check_bgtasks FAILED (' + failures.length + ')\n  - ' + failures.join('\n  - ')); process.exit(1); }
  console.log('check_bgtasks OK: start and end records, quoted records ignored, stale and orphaned labels, token attribution, incremental scan and cache, page');
}
main().catch((e) => { console.error('check_bgtasks threw: ' + (e && e.stack || e)); process.exit(1); });
