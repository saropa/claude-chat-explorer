/**
 * Reads transcript lines (main chat or subagent) into the start, end and event records of background work: shells,
 * background agents, Monitor watches and cron jobs. Pure (no file access, no vscode), so the checks drive it directly.
 *
 * Why not bgAgents.ts: that tracker feeds the live dots and reads only the parent transcript. This one also has to read
 * subagent transcripts, where a launch is only tool-result text, and must keep tasks long after the dots drop them.
 */
import { Ev, eventOf } from './accountUsage';

export type TaskKind = 'shell' | 'agent' | 'monitor' | 'cron';

/** One launch (or resume) of a background task. Short key names are not used: the cache file is small either way. */
export interface Start {
  kind: TaskKind;
  at: number;
  desc: string;
  out?: string; // the output file, when the launch record named it
  cmd?: string; // shell: the command text (cut and with spaces collapsed), kept so a running process can be matched to the task
  timeoutMs?: number; // monitor: when the watch ends by itself
  persistent?: boolean; // monitor: no timeout
  fireAt?: number; // cron: next run
  recurring?: boolean;
  durable?: boolean; // cron: written to disk, so it outlives the process that made it
  schedule?: string;
}

/** What one transcript file has told so far. Everything except `uses` is saved in the scan cache. */
export interface FileFacts {
  session: string; // the chat this file belongs to
  starts: { [id: string]: Start };
  ends: { [id: string]: number }; // task id -> time of the newest end record
  events: { [id: string]: number }; // monitor id -> time of its newest event
  usage: Ev[]; // recent billed replies of this file
  wakes: { [id: string]: Ev[] }; // monitor id -> recent replies that answered its events
  wake?: string; // the monitor whose event the model is answering right now
  customTitle?: string;
  aiTitle?: string;
  lastPrompt?: string;
  cwd?: string;
  /** Raw tool_use lines by id, kept only until their result arrives; parsed only when the result starts a task. */
  uses: Map<string, string>;
}

export const newFacts = (session: string): FileFacts => ({ session, starts: {}, ends: {}, events: {}, usage: [], wakes: {}, uses: new Map() });

const DESC_MAX = 300; // characters of a command or prompt kept per task
const USES_MAX = 24; // tool calls awaiting a result; parallel calls rarely exceed a handful
const TITLE_LINE_MAX = 20000; // title rows are short; a longer line holding the key is message text

/** Tools whose call is needed to understand its result. */
const TOOL_USE = /"type":"tool_use","id":"([\w-]+)","name":"(?:Bash|PowerShell|Agent|Task|Monitor|CronCreate|CronDelete|TaskStop|TaskOutput|SendMessage)"/g;

/** A tool result is parsed only when its line holds one of these; every other result is skipped without a JSON parse. */
const RESULT_MARKS = ['backgroundTaskId', 'async_launched', 'running in background with ID', 'moved to the background (ID', 'backgrounded by user with ID',
  'Async agent launched', 'Monitor started', '"persistent":', 'Scheduled ', 'Cancelled job', 'stopped task', 'No task found with ID', 'resumedAgentId', '<task_id>'];

/**
 * The three ways a shell result says it went to the background. Only the text of a subagent log is this loose (the main
 * log has a structured id), so shellOf() also demands that the sentence starts a line and names an output file of this
 * very session: a command that merely prints such a sentence (a search over transcripts) must not count as a launch.
 */
const SHELL_TEXT = /^Command [^\n]*?(?:running in background with ID: |moved to the background \(ID: |backgrounded by user with ID: )(\w+)\)?\. Output is being written to: (.+?\.output)/m;

/** [task id, output file] of a shell launch described in result text, if it is one of this session's. */
function shellOf(t: string, session: string): [string, string] | undefined {
  const m = SHELL_TEXT.exec(t);
  if (!m) { return undefined; }
  // <temp>/claude/<hash>/<session>/tasks/<id>.output, with either kind of separator.
  const parts = m[2].split(/[\\/]/);
  return parts.at(-1) === `${m[1]}.output` && parts.at(-2) === 'tasks' && parts.at(-3) === session ? [m[1], m[2]] : undefined;
}

/** A copy that does not keep the whole source line alive (V8 substrings reference their parent string). */
const own = (s: string): string => Buffer.from(s, 'utf8').toString('utf8');
const clip = (v: unknown): string => (typeof v === 'string' ? own(v.replace(/\s+/g, ' ').trim().slice(0, DESC_MAX)) : '');
const text = (v: unknown): string => (typeof v === 'string' ? v : Array.isArray(v) ? v.map((b: any) => (typeof b?.text === 'string' ? b.text : '')).join('') : '');

/**
 * Applies one transcript line. `usageSince`: replies older than this are not kept (they cannot count as recent);
 * pass Infinity to skip usage altogether for a file that has been silent for long.
 */
export function feedLine(f: FileFacts, line: Buffer, usageSince: number): void {
  // Request logs repeat the whole conversation, including old launches and notices: reading them would revive tasks.
  if (line.subarray(0, 300).includes('"type":"api-request')) { return; }
  if (line.length < TITLE_LINE_MAX) { takeMeta(f, line); }
  if (line.includes('"type":"assistant"')) {
    if (line.includes('"type":"tool_use"')) { rememberUse(f, line); }
    if (usageSince !== Infinity && line.includes('"usage"')) { takeUsage(f, line, usageSince); }
    return; // an assistant row never starts or ends a task, even when its text quotes a notification
  }
  const notice = line.includes('<task-notification>');
  const result = line.includes('"tool_result"');
  // A new prompt from the user ends the turn that a monitor event started, so later replies are not billed to it.
  if (f.wake && !notice && !result && line.includes('"type":"user"')) { f.wake = undefined; }
  if (!notice && !(result && RESULT_MARKS.some((m) => line.includes(m)))) { return; }
  let o: any;
  try { o = JSON.parse(line.toString('utf8')); } catch { return; } // a damaged line is skipped, the rest still counts
  const at = Date.parse(String(o?.timestamp ?? o?.attachment?.timestamp));
  if (!Number.isFinite(at)) { return; } // without a time, start and end cannot be ordered
  if (notice) { takeNotice(f, o, at); }
  if (result && o?.type === 'user' && Array.isArray(o.message?.content)) {
    for (const b of o.message.content) { if (b?.type === 'tool_result') { takeResult(f, o, b, at); } }
  }
}

/** Session title and folder, from whichever rows carry them. */
function takeMeta(f: FileFacts, line: Buffer): void {
  const wantsCwd = !f.cwd && line.includes('"cwd":"');
  if (!wantsCwd && !line.includes('"customTitle":"') && !line.includes('"aiTitle":"') && !line.includes('"lastPrompt":"')) { return; }
  try {
    const o = JSON.parse(line.toString('utf8'));
    if (!f.cwd && typeof o.cwd === 'string') { f.cwd = own(o.cwd); }
    // Later rows replace earlier ones: the newest title is the current one.
    if (typeof o.customTitle === 'string' && o.customTitle) { f.customTitle = clip(o.customTitle); }
    if (typeof o.aiTitle === 'string' && o.aiTitle) { f.aiTitle = clip(o.aiTitle); }
    if (typeof o.lastPrompt === 'string' && o.lastPrompt) { f.lastPrompt = clip(o.lastPrompt); }
  } catch { /* not a whole JSON row */ }
}

/** Keeps the raw line of a tool call until its result arrives, dropping the oldest beyond the limit. */
function rememberUse(f: FileFacts, line: Buffer): void {
  const s = line.toString('utf8');
  for (const m of s.matchAll(TOOL_USE)) {
    f.uses.set(m[1], s);
    if (f.uses.size > USES_MAX) { f.uses.delete(f.uses.keys().next().value as string); }
  }
}

/** The name and input of a remembered tool call; the call is forgotten once read. */
function useOf(f: FileFacts, id: string): { name: string; input: any } | undefined {
  const line = f.uses.get(id);
  if (!line) { return undefined; }
  f.uses.delete(id);
  try {
    const b = JSON.parse(line).message.content.find((x: any) => x?.type === 'tool_use' && x.id === id);
    return b ? { name: String(b.name), input: b.input ?? {} } : undefined;
  } catch { return undefined; }
}

/** One billed reply: kept for the file, and for the monitor whose event it answers. */
function takeUsage(f: FileFacts, line: Buffer, since: number): void {
  const e = eventOf(line.toString('utf8'));
  if (!e || e[0] < since) { return; }
  e[5] = own(e[5]); e[6] = own(e[6]);
  f.usage.push(e);
  if (f.wake) { (f.wakes[f.wake] ??= []).push(e); }
}

/**
 * Task notifications arrive as a user row, a queue row or a queued-command attachment. Only text that IS a notification
 * counts: a prompt or file that quotes one must not close a task.
 */
function takeNotice(f: FileFacts, o: any, at: number): void {
  const queued = o.type === 'queue-operation';
  const body = queued ? text(o.content) : o.type === 'attachment' && o.attachment?.type === 'queued_command' ? text(o.attachment.prompt)
    : o.type === 'user' ? text(typeof o.message?.content === 'string' ? o.message.content : o.message?.content?.filter?.((b: any) => b?.type === 'text')) : '';
  const head = body.trimStart();
  if (!head.startsWith('<task-notification>') && !head.startsWith('[SYSTEM NOTIFICATION')) { return; }
  for (const block of body.split('<task-notification>').slice(1)) {
    // The tags that matter come before the free text, which may itself contain tag-like words.
    const top = block.split(/<result>|<event>/)[0];
    const id = /<task-id>(\w+)<\/task-id>/.exec(top)?.[1];
    if (!id) { continue; }
    if (/<status>\w+<\/status>/.test(top)) { end(f, id, at); continue; }
    // A monitor event has no status: the watch goes on. Treating it as an end would hide a monitor that is still firing.
    if (top.includes('<summary>Monitor event:')) {
      f.events[own(id)] = at;
      if (!queued) { f.wake = own(id); } // queued is not yet delivered, so no reply answers it yet
    }
  }
}

function end(f: FileFacts, id: string, at: number): void {
  f.ends[own(id)] = Math.max(at, f.ends[id] ?? 0);
}

function start(f: FileFacts, id: string, s: Start): void {
  f.starts[own(id)] = s;
}

/** One tool result: does it start a task, or end one? */
function takeResult(f: FileFacts, o: any, b: any, at: number): void {
  const use = useOf(f, String(b.tool_use_id));
  const name = use?.name ?? '', input = use?.input ?? {};
  // Main transcripts carry a structured result; subagent transcripts only the text the model saw.
  const r: any = o.toolUseResult && typeof o.toolUseResult === 'object' ? o.toolUseResult : {};
  const t = text(b.content);
  const label = clip(input.description) || clip(input.command);
  if (name === 'TaskStop') {
    // "No task found" means there is nothing left to stop, which is an end as well.
    const m = /Successfully stopped task: (\w+)|No task found with ID: (\w+)/.exec(t);
    if (m) { end(f, m[1] ?? m[2], at); }
    return;
  }
  if (name === 'TaskOutput') {
    const m = /<task_id>(\w+)<\/task_id>[\s\S]*?<status>(?:completed|failed|killed|stopped)</.exec(t);
    if (m) { end(f, m[1], at); }
    return;
  }
  if (b.is_error) { return; } // a refused or failed call starts nothing
  if (name === 'CronDelete') {
    const id = typeof r.id === 'string' ? r.id : typeof input.id === 'string' ? input.id : '';
    if (id) { end(f, id, at); }
    return;
  }
  if (name === 'CronCreate') {
    const id = typeof r.id === 'string' ? r.id : /^Scheduled [\w -]*?(?:task|job) (\w+)/.exec(t)?.[1];
    if (!id) { return; }
    start(f, id, { kind: 'cron', at, desc: clip(input.prompt), schedule: clip(r.humanSchedule ?? input.cron), recurring: (r.recurring ?? input.recurring) !== false && String(r.recurring ?? input.recurring) !== 'false', durable: String(r.durable ?? input.durable) === 'true', fireAt: typeof r.nextFireAt === 'number' ? r.nextFireAt : undefined });
    return;
  }
  if (name === 'SendMessage') {
    // A message to a finished agent starts it again; no new launch record is written for that.
    const id = typeof r.resumedAgentId === 'string' ? r.resumedAgentId : /"resumedAgentId":"(\w+)"/.exec(t)?.[1];
    if (id) { start(f, id, { kind: 'agent', at, desc: clip(input.summary) }); }
    return;
  }
  const monitor = typeof r.taskId === 'string' && 'persistent' in r ? r.taskId : name === 'Monitor' ? /^Monitor started \(task (\w+)/.exec(t)?.[1] : undefined;
  if (monitor) {
    const timeout = Number(r.timeoutMs ?? input.timeout_ms);
    start(f, monitor, { kind: 'monitor', at, desc: label, timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : undefined, persistent: String(r.persistent ?? input.persistent) === 'true' });
    return;
  }
  const agent = r.status === 'async_launched' && typeof r.agentId === 'string' ? r.agentId
    : (name === 'Agent' || name === 'Task') && t.startsWith('Async agent launched') ? /agentId: (\w+)/.exec(t)?.[1] : undefined;
  if (agent) { start(f, agent, { kind: 'agent', at, desc: clip(r.description ?? input.description) }); return; }
  const said = name === 'Bash' || name === 'PowerShell' ? shellOf(t, f.session) : undefined;
  const shell = typeof r.backgroundTaskId === 'string' ? r.backgroundTaskId : said?.[0];
  if (shell) {
    const out = typeof r.backgroundOutputPath === 'string' ? r.backgroundOutputPath : said?.[1];
    // The command is kept apart from the description (which wins when both exist) for matching the task to an OS process.
    start(f, shell, { kind: 'shell', at, desc: label, out: out ? own(out) : undefined, cmd: clip(input.command) || undefined });
  }
}
