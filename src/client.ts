import * as path from 'path';
import { Worker } from 'worker_threads';
import { ERROR_STRINGS } from './stringsErrors';

export const TIMEOUT_MS = 3000;
/** Account & Usage scans every transcript (about 7 s cold on 2,000+ files), so it gets a longer request timeout. */
export const ACCT_TIMEOUT_MS = 60000;
// Failure messages stay English here (they are thrown, posted and compared); the place that shows one translates it with
// knownMessage / msgKnown, which find it in ERROR_STRINGS.
export const TIMEOUT_MSG: string = ERROR_STRINGS.searchTimedOut;
export const RESTART_MSG: string = ERROR_STRINGS.workerRestarted;
export const EDITOR_MSG: string = ERROR_STRINGS.editorInterrupted;

type Msg = { t: string; [k: string]: any };
type Kind = 'search' | 'editor';
interface Job { id: number; kind: Kind; onMsg: (m: Msg) => void; onEnd: (reason: 'done' | 'cancel' | 'timeout' | 'error') => void; timer?: NodeJS.Timeout; told?: boolean; }
interface Req { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout; }

const RETRY_MAX = 3;
const RETRY_WINDOW_MS = 60000;
type End = 'done' | 'cancel' | 'timeout' | 'error';

/**
 * Host side of the worker: spawns out/worker.js, routes replies, enforces the search timeout
 * (a stall of TIMEOUT_MS with no message from the worker terminates and restarts it), cancels the
 * previous job of the same kind when a new one starts, and restarts a worker that dies (at most 3 times a minute).
 */
export class WorkerClient {
  private w?: Worker;
  private seq = 0;
  private jobs = new Map<Kind, Job>(); // one slot per kind: a search never cancels an editor job
  private reqs = new Map<number, Req>();
  private queue: Msg[] = []; // posts made while no worker is up; sent by start()
  private starts: number[] = [];
  private dead = false; // gave up restarting
  private disposed = false;
  onEvent?: (m: Msg) => void;
  onError?: (where: string, e: unknown) => void;

  constructor(private readonly dir: string, private readonly root = '') {}

  start(): void {
    if (this.disposed) { return; }
    const w = new Worker(path.join(__dirname, 'worker.js'));
    this.w = w;
    w.on('message', (m: Msg) => { if (this.w === w) { this.route(m); } }); // ignore a replaced worker
    w.on('error', (e) => { if (this.w === w) { this.onError?.('worker', e); } });
    w.on('exit', () => { if (this.w === w) { this.w = undefined; this.crashed(); } });
    w.postMessage({ t: 'init', dir: this.dir, root: this.root });
    for (const m of this.queue.splice(0)) { w.postMessage(m); }
  }

  /** The worker died on its own: end the search, fail requests, and start a new one within the retry limit. */
  private crashed(): void {
    if (this.disposed) { return; }
    this.failAll('error', ERROR_STRINGS.workerStopped);
    const now = Date.now();
    this.starts = this.starts.filter((t) => now - t < RETRY_WINDOW_MS);
    if (this.starts.length >= RETRY_MAX) {
      this.dead = true;
      const message = ERROR_STRINGS.workerKeepsStopping; // English on purpose: the panel translates it where it shows it
      this.onError?.('worker', new Error(message));
      this.onEvent?.({ t: 'fatal', message });
      return;
    }
    this.starts.push(now);
    this.start();
  }

  /** True (and counted) when another worker start fits the 3-per-minute limit. */
  private canRestart(): boolean {
    const now = Date.now();
    this.starts = this.starts.filter((t) => now - t < RETRY_WINDOW_MS);
    if (this.starts.length >= RETRY_MAX) { return false; }
    this.starts.push(now);
    return true;
  }

  /** End every running job (the error path shows it) and reject pending requests. */
  private failAll(why: End, message: string): void {
    for (const j of [...this.jobs.values()]) { this.finish(j, why, message); }
    for (const r of this.reqs.values()) { clearTimeout(r.timer); r.reject(new Error(message)); }
    this.reqs.clear();
    this.queue = [];
  }

  /** Post now, or queue until the worker is up; false when the worker is gone for good. */
  private send(m: Msg): boolean {
    if (this.dead || this.disposed) { return false; }
    if (this.w) { this.w.postMessage(m); } else { this.queue.push(m); }
    return true;
  }

  private route(m: Msg): void {
    if (m.t === 'reply') {
      const r = this.reqs.get(m.req);
      if (!r) { return; }
      clearTimeout(r.timer);
      this.reqs.delete(m.req);
      if (m.error) { r.reject(new Error(m.error)); } else { r.resolve(m.value); }
    } else if (m.id !== undefined) { const j = [...this.jobs.values()].find((x) => x.id === m.id); if (j) { this.jobMsg(j, m); } }
    else if (m.id === undefined) { this.onEvent?.(m); }
  }

  private arm(j: Job): void {
    clearTimeout(j.timer);
    j.timer = setTimeout(() => void this.restart('timeout'), TIMEOUT_MS);
  }

  private jobMsg(j: Job, m: Msg): void {
    this.arm(j);
    if (m.t === 'done' || m.t === 'error') { j.told = true; }
    j.onMsg(m);
    if (m.t === 'done' || m.t === 'error') { this.finish(j, m.t); }
  }

  /** An 'error' end always reaches the job as one error message first, unless the worker already sent one. */
  private finish(j: Job, why: End, message = RESTART_MSG): void {
    clearTimeout(j.timer);
    if (why === 'error' && !j.told) {
      j.told = true;
      try { j.onMsg({ t: 'error', id: j.id, message }); } catch (e) { this.onError?.('worker', e); }
    }
    if (this.jobs.get(j.kind) === j) { this.jobs.delete(j.kind); }
    j.onEnd(why);
  }

  /** Kill the worker (awaited) and start a fresh one; the current search ends with why and pending requests fail. */
  async restart(why: End = 'error'): Promise<void> {
    const old = this.w;
    this.w = undefined; // its late messages and exit are ignored from here on
    const running = [...this.jobs.values()];
    for (const r of this.reqs.values()) { clearTimeout(r.timer); r.reject(new Error(TIMEOUT_MSG)); }
    this.reqs.clear();
    for (const j of running) { // a timeout is the search's own end; a running editor job ends with its own message
      if (why === 'timeout' && j.kind !== 'search') { this.finish(j, 'error', EDITOR_MSG); } else { this.finish(j, why); }
    }
    try { await old?.terminate(); } catch (e) { this.onError?.('worker terminate', e); }
    this.start();
  }

  /** Start a search (or an editor job); a running job of the same kind is canceled first. */
  search(p: { [k: string]: any }, onMsg: Job['onMsg'], onEnd: Job['onEnd'], kind: Kind = 'search'): void {
    this.cancel(kind);
    const j: Job = { id: ++this.seq, kind, onMsg, onEnd };
    this.jobs.set(kind, j); // the timer starts when the worker reports 'started' (after any index wait)
    // No worker will ever answer (disposed or past the restart limit), so end the job now with the reason.
    if (!this.send({ ...p, t: kind, id: j.id })) { this.failAll('error', ERROR_STRINGS.workerNotRunning); }
  }

  cancel(kind: Kind = 'search'): void {
    const j = this.jobs.get(kind);
    if (!j) { return; }
    this.w?.postMessage({ t: 'cancel', id: j.id });
    this.finish(j, 'cancel');
  }

  /** One request with its own timeout; rejects on timeout, restarting the worker; a background request restarts it only while no job runs; a soft request never restarts it. */
  request(m: Msg, background = false, soft = false, timeoutMs = TIMEOUT_MS * 2): Promise<any> {
    const req = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.reqs.delete(req);
        if (soft) { /* reject only: a slow detail request must not kill a running search */ } else if (!background) { void this.restart('error'); } else if (this.jobs.size === 0 && this.canRestart()) { void this.restart('error'); }
        reject(new Error(TIMEOUT_MSG));
      }, timeoutMs);
      this.reqs.set(req, { resolve, reject, timer });
      // Same as in search(): a request that cannot be sent is rejected at once instead of waiting for its timeout.
      if (!this.send({ ...m, req })) { clearTimeout(timer); this.reqs.delete(req); reject(new Error(ERROR_STRINGS.workerNotRunning)); }
    });
  }

  async dispose(): Promise<void> {
    try { await Promise.race([this.request({ t: 'dispose' }), new Promise((r) => setTimeout(r, 4000))]); } catch { /* worker gone */ }
    this.disposed = true;
    const w = this.w;
    this.w = undefined;
    await w?.terminate();
  }
}
