/**
 * Finds background tasks with a start record and no end record across every project's transcripts. Incremental: each
 * file is read once, then only its new bytes, and what was learned is saved to a cache file so reopening is quick.
 * No vscode import: it runs in bgTaskWorker.ts, off the extension host, and in the checks.
 */
import * as fs from 'fs';
import * as path from 'path';
import { dedupe, Ev } from './accountUsage';
import { BG_STALE_MS } from './bgAgents';
import { FileFacts, feedLine, newFacts, Start, TaskKind } from './bgTaskParse';
import { pidAlive } from './liveState';

/** "Recently": the window for token use. One place, so the label, the tooltip and the sum agree. */
export const RECENT_MS = 15 * 60 * 1000;
const CACHE_VERSION = 1; // raise when the parser learns something new, so old files are read again
const CHUNK = 4 * 1024 * 1024; // bytes held per read, whatever the file size
const MAX_LINE = 8 * 1024 * 1024; // a longer line is skipped: no launch or notice is that large
const PENDING_MS = 24 * 60 * 60 * 1000; // a file silent this long keeps no tool calls waiting for a result
const EXPIRY_GRACE_MS = 60 * 1000; // a monitor or one-shot job is given a minute past its end time
const PROGRESS_EVERY = 50; // files between progress reports
const MAX_DEPTH = 3; // folders below a session folder searched for subagent logs

/** Is the process that started the task still there? `earlier`: the session runs, but in a process started after the task. */
export type ProcState = 'alive' | 'earlier' | 'dead';
/** `burning`: replies attributable to the task used tokens recently. `unknown`: nothing in the logs can be attributed. */
export type CostState = 'burning' | 'idle' | 'unknown';

export interface TaskRow {
  id: string;
  kind: TaskKind;
  desc: string;
  session: string;
  title: string;
  project: string;
  owner: string; // description of the subagent that started it; '' for the main chat
  inSubagent: boolean;
  ownerEnded: boolean; // that subagent has finished
  finished: boolean; // agent task: Claude Code marked its log finished although no end notice was found
  startedAt: number;
  lastAt: number; // newest sign of life: output, log write, monitor event; the start when there is none
  lastKnown: boolean; // false when lastAt is only the start time
  process: ProcState;
  cost: CostState;
  tokens: { io: number; cache: number } | null; // null: tokens cannot be attributed to this kind of task
  stale: boolean;
  dead: boolean; // dead or probably dead, see probablyDead()
  durable: boolean;
  schedule: string;
  fireAt?: number;
  /** Transcript folder name of the owning session's project (the folder under ~/.claude/projects): the key for "current project". */
  projectDir: string;
  /** Path of the owning session's main transcript, whether or not the file exists; the open action checks it before opening. */
  transcript: string;
  /** The subagent that IS this task (agent kind); '' for other kinds. */
  agentId: string;
  /** The subagent whose log launched this task; '' when the main chat did. */
  ownerId: string;
  /** PID of the owning session's Claude process; 0 when no session file names one (never guessed). */
  pid: number;
  /** `running`: that PID is alive. `exited`: a session file named it and it is gone. `none`: no PID is known. */
  pidState: 'running' | 'exited' | 'none';
  /** Output file of a shell, or the log file of an agent; '' when the logs name none. */
  outFile: string;
}

export interface ScanResult { rows: TaskRow[]; files: number; unread: number; at: number; }
export interface ScanPaths { root: string; sessions: string; cache?: string; }

interface FileState { size: number; mtime: number; offset: number; session: string; agent: string; dir: string; facts: FileFacts; }
interface Found { file: string; session: string; agent: string; dir: string; }

export class BgTaskScanner {
  private files = new Map<string, FileState>();
  private loaded = false;
  private dirty = false;

  constructor(private readonly paths: ScanPaths, private readonly alive: (pid: number) => boolean = pidAlive) {}

  /** Brings every transcript up to date and returns the open tasks. */
  async scan(onProgress?: (done: number, total: number) => void, now = Date.now()): Promise<ScanResult> {
    await this.load();
    const found = await this.find();
    const seen = new Set<string>();
    let done = 0, unread = 0;
    for (const x of found) {
      seen.add(x.file);
      try { await this.update(x, now); } catch { unread++; } // one locked or deleted file must not end the scan
      if (++done % PROGRESS_EVERY === 0) { onProgress?.(done, found.length); }
    }
    // A deleted transcript takes its tasks with it.
    for (const f of this.files.keys()) { if (!seen.has(f)) { this.files.delete(f); this.dirty = true; } }
    const rows = await this.rows(now);
    await this.save();
    return { rows, files: found.length, unread, at: now };
  }

  /** Every transcript: <project>/<session>.jsonl and the agent-<id>.jsonl files under <project>/<session>/. */
  private async find(): Promise<Found[]> {
    const out: Found[] = [];
    const list = async (d: string): Promise<fs.Dirent[]> => { try { return await fs.promises.readdir(d, { withFileTypes: true }); } catch { return []; } };
    // `dir` of a subagent log is its project folder, the same as its chat's, for the project name fallback.
    const subagents = async (d: string, session: string, project: string, depth: number): Promise<void> => {
      for (const e of await list(d)) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) { if (depth < MAX_DEPTH) { await subagents(p, session, project, depth + 1); } continue; }
        const m = /^agent-(\w+)\.jsonl$/.exec(e.name);
        if (m) { out.push({ file: p, session, agent: m[1], dir: project }); }
      }
    };
    for (const project of await list(this.paths.root)) {
      const dir = path.join(this.paths.root, project.name);
      // The projects folder may hold links, so anything that is not a plain file is tried as a folder.
      for (const e of await list(dir)) {
        if (e.isDirectory()) { await subagents(path.join(dir, e.name), e.name, dir, 0); }
        else if (e.name.endsWith('.jsonl')) { out.push({ file: path.join(dir, e.name), session: e.name.slice(0, -6), agent: '', dir }); }
      }
    }
    return out;
  }

  /** Reads what one transcript gained since the last scan. */
  private async update(x: Found, now: number): Promise<void> {
    const st = await fs.promises.stat(x.file);
    let s = this.files.get(x.file);
    if (!s || st.size < s.offset) { s = { size: 0, mtime: 0, offset: 0, session: x.session, agent: x.agent, dir: x.dir, facts: newFacts(x.session) }; this.files.set(x.file, s); } // new or rewritten
    if (st.size !== s.size || st.mtimeMs !== s.mtime) {
      const since = now - st.mtimeMs <= RECENT_MS ? now - RECENT_MS : Infinity; // a long-silent file has no recent usage to find
      s.offset = await readLines(x.file, s.offset, st.size, (l) => feedLine(s!.facts, l, since));
      s.size = st.size;
      s.mtime = st.mtimeMs;
      this.dirty = true;
    }
    prune(s, now);
  }

  /** Open tasks: the newest start of each id that no end record, in any file, is newer than. */
  private async rows(now: number): Promise<TaskRow[]> {
    const ends = new Map<string, number>(), events = new Map<string, number>(), wakes = new Map<string, Ev[]>();
    const starts = new Map<string, { s: Start; file: FileState; desc: string }>();
    const mains = new Map<string, FileState>(), agents = new Map<string, { path: string; f: FileState }>();
    for (const [p, f] of this.files) {
      if (f.agent) { agents.set(f.agent, { path: p, f }); } else { mains.set(f.session, f); }
      // End records can sit in the parent log or a subagent log, so they are merged over all files first.
      for (const [id, at] of Object.entries(f.facts.ends)) { ends.set(id, Math.max(at, ends.get(id) ?? 0)); }
      for (const [id, at] of Object.entries(f.facts.events)) { events.set(id, Math.max(at, events.get(id) ?? 0)); }
      for (const [id, ev] of Object.entries(f.facts.wakes)) { wakes.set(id, [...(wakes.get(id) ?? []), ...ev]); }
      for (const [id, s] of Object.entries(f.facts.starts)) {
        const old = starts.get(id);
        // A forked chat copies old records: on a tie the file of the session that owns the output file wins.
        const better = !old || s.at > old.s.at || (s.at === old.s.at && !!s.out && s.out.includes(f.session));
        if (better) { starts.set(id, { s, file: f, desc: s.desc || old?.desc || '' }); }
        else if (!old.desc) { old.desc = s.desc; }
      }
    }
    const procs = await readProcesses(this.paths.sessions, this.alive);
    const rows: TaskRow[] = [];
    for (const [id, { s, file, desc }] of starts) {
      const ended = ends.get(id);
      if (ended !== undefined && ended >= s.at) { continue; }
      if (expired(s, now)) { continue; }
      const main = mains.get(file.session);
      const own = s.kind === 'agent' ? agents.get(id) : undefined;
      const meta = own ? await readMeta(own.path) : undefined;
      const parent = file.agent ? await readMeta(agents.get(file.agent)?.path) : undefined;
      // Last sign of life, from whichever of these exists for this kind.
      const signs = [events.get(id) ?? 0, own?.f.mtime ?? 0, s.out ? await mtimeOf(s.out) : 0].filter((n) => n > 0);
      const lastAt = Math.max(s.at, ...signs);
      let tokens: TaskRow['tokens'] = null;
      if (s.kind === 'agent' && own) { tokens = sum(own.f.facts.usage, now); }
      // A monitor costs tokens only through the replies to its events.
      else if (s.kind === 'monitor') { tokens = sum(wakes.get(id) ?? [], now); }
      const burning = !!tokens && tokens.io + tokens.cache > 0;
      const known = procs.get(file.session) ?? [];
      // Only live processes decide the state; exited ones are kept just so the row can still name the PID.
      const proc = procState(known.filter((p) => p.alive).map((p) => p.startedAt), s.at);
      const who = pickProc(known, s.at);
      const stale = now - lastAt > BG_STALE_MS;
      rows.push({
        id, kind: s.kind, desc: desc || meta?.description || '', session: file.session,
        title: main?.facts.customTitle || main?.facts.aiTitle || main?.facts.lastPrompt || '',
        project: projectName(main?.facts.cwd ?? file.facts.cwd, file.dir),
        owner: parent?.description ?? '', inSubagent: !!file.agent,
        ownerEnded: !!file.agent && (parent?.finished === true || (ends.get(file.agent) ?? 0) >= s.at),
        finished: meta?.finished === true,
        startedAt: s.at, lastAt, lastKnown: signs.length > 0,
        process: proc,
        // A shell calls no model, so it is idle by nature; a cron job's runs cannot be told apart from other replies.
        cost: burning ? 'burning' : s.kind === 'cron' || (s.kind === 'agent' && !own) ? 'unknown' : 'idle',
        tokens, stale, durable: !!s.durable, schedule: s.schedule ?? '', fireAt: s.fireAt,
        projectDir: path.basename(file.dir),
        // The main transcript sits in the project folder as <session>.jsonl, also for a task found in a subagent log.
        transcript: path.join(file.dir, file.session + '.jsonl'),
        agentId: s.kind === 'agent' ? id : '', ownerId: file.agent,
        pid: who?.pid ?? 0, pidState: !who ? 'none' : who.alive ? 'running' : 'exited',
        // A shell's output file when the launch named it, else the log of the agent itself.
        outFile: s.out ?? own?.path ?? '',
        dead: probablyDead({ process: proc, stale, burning, lastAt, lastKnown: signs.length > 0 }, now),
      });
    }
    // What costs money first, then what can still be running, then the oldest.
    const rank = (r: TaskRow) => (r.cost === 'burning' ? 0 : r.process === 'alive' ? 1 : 2);
    return rows.sort((a, b) => rank(a) - rank(b) || a.startedAt - b.startedAt);
  }

  /** Reads the cache once; a missing, damaged or older-version cache just means a full read. */
  private async load(): Promise<void> {
    if (this.loaded) { return; }
    this.loaded = true;
    if (!this.paths.cache) { return; }
    try {
      const c = JSON.parse(await fs.promises.readFile(this.paths.cache, 'utf8'));
      if (c.v !== CACHE_VERSION) { return; }
      for (const [p, f] of Object.entries<any>(c.files)) { this.files.set(p, { ...f, facts: { ...newFacts(f.session), ...f.facts, uses: new Map(f.facts.uses ?? []) } }); }
    } catch { /* no cache yet */ }
  }

  /** Saves what was read. Written beside the target and renamed, so a killed worker cannot leave half a file. */
  private async save(): Promise<void> {
    const target = this.paths.cache;
    if (!target || !this.dirty) { return; }
    const files = Object.fromEntries([...this.files].map(([p, f]) => [p, { ...f, facts: { ...f.facts, uses: [...f.facts.uses] } }]));
    try {
      await fs.promises.mkdir(path.dirname(target), { recursive: true });
      const tmp = `${target}.${process.pid}.tmp`; // per process: two windows may save at once
      await fs.promises.writeFile(tmp, JSON.stringify({ v: CACHE_VERSION, files }));
      await fs.promises.rename(tmp, target);
      this.dirty = false;
    } catch { /* the cache only saves time; the next scan tries again */ }
  }
}

/** Feeds every complete line from `from` on, in fixed-size chunks; returns the offset after the last complete line. */
async function readLines(file: string, from: number, size: number, onLine: (l: Buffer) => void): Promise<number> {
  const fh = await fs.promises.open(file, 'r');
  try {
    const buf = Buffer.allocUnsafe(Math.min(CHUNK, Math.max(1, size - from)));
    let pos = from, done = from, parts: Buffer[] = [], held = 0, skipping = false;
    while (pos < size) {
      const { bytesRead } = await fh.read(buf, 0, Math.min(buf.length, size - pos), pos);
      if (!bytesRead) { break; }
      let at = 0;
      for (let nl = buf.indexOf(10); nl >= 0 && nl < bytesRead; nl = buf.indexOf(10, at)) {
        const piece = buf.subarray(at, nl);
        if (!skipping) { onLine(held ? Buffer.concat([...parts, piece]) : piece); }
        parts = []; held = 0; skipping = false;
        at = nl + 1;
        done = pos + at;
      }
      // The unfinished rest is copied out, since the buffer is reused for the next chunk.
      if (at < bytesRead && !skipping) {
        parts.push(Buffer.from(buf.subarray(at, bytesRead)));
        held += bytesRead - at;
        if (held > MAX_LINE) { parts = []; held = 0; skipping = true; }
      }
      pos += bytesRead;
    }
    return done;
  } finally { await fh.close(); }
}

/** Drops what no longer matters, so memory and the cache stay small across thousands of files. */
function prune(s: FileState, now: number): void {
  const recent = (e: Ev) => e[0] >= now - RECENT_MS;
  if (s.facts.usage.length) { s.facts.usage = s.facts.usage.filter(recent); }
  for (const [id, ev] of Object.entries(s.facts.wakes)) {
    const keep = ev.filter(recent);
    if (keep.length) { s.facts.wakes[id] = keep; } else { delete s.facts.wakes[id]; }
  }
  if (now - s.mtime > PENDING_MS) { s.facts.uses.clear(); s.facts.wake = undefined; }
}

/**
 * Dead or probably dead: the process that started the task is gone, or nothing was heard from it for the stale limit.
 * A task that is using tokens, or showed a sign of life recently, is demonstrably active and never counts. The start
 * record alone is not a sign of life, so a task orphaned right after its launch counts at once.
 */
function probablyDead(t: { process: ProcState; stale: boolean; burning: boolean; lastAt: number; lastKnown: boolean }, now: number): boolean {
  if (t.burning || (t.lastKnown && now - t.lastAt <= RECENT_MS)) { return false; }
  return t.process !== 'alive' || t.stale;
}

/** True when the record itself says the task is over: a timed monitor past its time, or a one-shot job past its run. */
function expired(s: Start, now: number): boolean {
  if (s.kind === 'monitor') { return !s.persistent && !!s.timeoutMs && now > s.at + s.timeoutMs + EXPIRY_GRACE_MS; }
  if (s.kind === 'cron') { return s.recurring === false && !!s.fireAt && now > s.fireAt + EXPIRY_GRACE_MS; }
  return false;
}

/** One process named by a ~/.claude/sessions/<pid>.json file. */
export interface SessionProc { pid: number; startedAt: number; alive: boolean; }

/** The processes of each session from ~/.claude/sessions/<pid>.json, live or not (an exited one still names its PID). */
async function readProcesses(dir: string, alive: (pid: number) => boolean): Promise<Map<string, SessionProc[]>> {
  const out = new Map<string, SessionProc[]>();
  let names: string[];
  try { names = await fs.promises.readdir(dir); } catch { return out; }
  for (const n of names) {
    if (!/^\d+\.json$/.test(n)) { continue; }
    try {
      const j = JSON.parse(await fs.promises.readFile(path.join(dir, n), 'utf8'));
      if (typeof j.sessionId !== 'string') { continue; }
      const pid = typeof j.pid === 'number' ? j.pid : parseInt(n, 10);
      out.set(j.sessionId, [...(out.get(j.sessionId) ?? []), { pid, startedAt: typeof j.startedAt === 'number' ? j.startedAt : 0, alive: alive(pid) }]);
    } catch { /* being rewritten */ }
  }
  return out;
}

/** The process to name on a row: a live one that could own the task, else any live one, else the newest exited one; undefined when none is known. */
function pickProc(procs: SessionProc[], taskAt: number): SessionProc | undefined {
  const live = procs.filter((p) => p.alive);
  return live.find((p) => p.startedAt <= taskAt) ?? live[0] ?? [...procs].sort((a, b) => b.startedAt - a.startedAt)[0];
}

/** A task cannot outlive its process, so a live process that started after the task is not the one running it. */
function procState(starts: number[] | undefined, taskAt: number): ProcState {
  if (!starts?.length) { return 'dead'; }
  return starts.some((s) => s <= taskAt) ? 'alive' : 'earlier';
}

/** The .meta.json beside a subagent log; undefined when there is none. */
async function readMeta(log: string | undefined): Promise<{ description?: string; finished?: boolean } | undefined> {
  if (!log) { return undefined; }
  try { return JSON.parse(await fs.promises.readFile(log.replace(/\.jsonl$/, '.meta.json'), 'utf8')); } catch { return undefined; }
}

const mtimeOf = async (f: string): Promise<number> => { try { return (await fs.promises.stat(f)).mtimeMs; } catch { return 0; } };

/** Tokens of the replies in the recent window; streamed repeats of one reply are counted once. */
function sum(evs: Ev[], now: number): { io: number; cache: number } {
  let io = 0, cache = 0;
  for (const [at, i, o, cr, cw] of dedupe(evs)) { if (at >= now - RECENT_MS) { io += i + o; cache += cr + cw; } }
  return { io, cache };
}

/** Last part of the chat's working folder; the encoded project folder name when no row carried one. */
function projectName(cwd: string | undefined, dir: string): string {
  return cwd?.split(/[\\/]/).filter(Boolean).pop() ?? path.basename(dir);
}
