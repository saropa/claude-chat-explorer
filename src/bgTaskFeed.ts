/**
 * The one source of background task data for both the sidebar and the Background Tasks tab: it owns the single scan
 * worker (so the two never scan twice at once), keeps the newest result, and applies the tasks the user dismissed.
 * No vscode import, so the checks drive it with a fake worker and a fake store.
 */
import type { ScanResult, TaskRow } from './bgTaskScan';

/** A task as the page and the sidebar see it. `key` names one launch of one task; `current` is true when its session belongs to this window's project. */
export interface ViewRow extends TaskRow { key: string; dismissed: boolean; current: boolean; }
export interface ViewResult extends Omit<ScanResult, 'rows'> { type: 'result'; rows: ViewRow[]; }
export type FeedMessage = ViewResult | { type: 'progress'; done: number; total: number } | { type: 'failed'; message: string };

/** The part of a worker thread the feed uses. */
export interface ScanWorker {
  on(event: 'message' | 'error' | 'exit', fn: (x: any) => void): unknown;
  postMessage(m: unknown): void;
  terminate(): unknown;
}
/** Where the dismissed keys are persisted. */
export interface DismissStore { get(): string[]; set(keys: string[]): PromiseLike<void>; }

/** Most dismissals remembered; the oldest go first, so the stored list cannot grow without limit. */
export const DISMISSED_MAX = 5000;

/** The start time is part of the key: an agent that is resumed later is a new launch and must show up again. */
export const taskKey = (r: Pick<TaskRow, 'id' | 'startedAt'>): string => `${r.id}:${r.startedAt}`;

/**
 * Dead or probably dead tasks, in total and per session. Dismissed ones do not count, and neither do tasks of other
 * projects unless `allProjects` is set: the sidebar button and the panel heading must show the same number for a scope.
 */
export function deadCounts(rows: ViewRow[], allProjects = false): { total: number; sessions: { [id: string]: number } } {
  const sessions: { [id: string]: number } = {};
  let total = 0;
  for (const r of rows) {
    if (!r.dead || r.dismissed || !(allProjects || r.current)) { continue; }
    total++;
    sessions[r.session] = (sessions[r.session] ?? 0) + 1;
  }
  return { total, sessions };
}

export class BgTaskFeed {
  private worker: ScanWorker | undefined;
  private raw: ScanResult | undefined;
  private readonly listeners: ((m: FeedMessage) => void)[] = [];

  /** `inProject`: does a task row belong to this window's project? Read on every result, so a changed workspace applies at once. */
  constructor(private readonly spawn: () => ScanWorker, private readonly store: DismissStore, private readonly log: (where: string, e: unknown) => void,
    private readonly inProject: (r: TaskRow) => boolean = () => true) {}

  /** Every progress report, result and failure goes to every listener. */
  listen(fn: (m: FeedMessage) => void): void { this.listeners.push(fn); }

  /** When the newest result was taken; 0 before the first one, so it always counts as out of date. */
  get at(): number { return this.raw?.at ?? 0; }

  /** The newest result with the current dismissals applied; undefined until the first scan is done. */
  result(): ViewResult | undefined {
    if (!this.raw) { return undefined; }
    // Read on every call: another window may have dismissed or restored something since.
    const dismissed = new Set(this.store.get());
    return { ...this.raw, type: 'result', rows: this.raw.rows.map((r) => ({ ...r, key: taskKey(r), dismissed: dismissed.has(taskKey(r)), current: this.inProject(r) })) };
  }

  /** Asks for a scan. The worker ignores the request while one is running, and its result reaches everyone. */
  scan(): void {
    try {
      if (!this.worker) { this.worker = this.start(); }
      this.worker.postMessage({ type: 'scan' });
    } catch (e) { this.log('background tasks scan', e); this.fail((e as Error).message); }
  }

  /** Hides tasks from the counts and the list. Nothing is deleted or stopped. */
  async dismiss(keys: string[]): Promise<void> {
    const kept = this.store.get().filter((k) => !keys.includes(k));
    await this.store.set([...kept, ...keys].slice(-DISMISSED_MAX));
    this.republish();
  }

  /** Brings dismissed tasks back. */
  async restore(keys: string[]): Promise<void> {
    await this.store.set(this.store.get().filter((k) => !keys.includes(k)));
    this.republish();
  }

  dispose(): void {
    const w = this.worker;
    this.worker = undefined;
    void w?.terminate();
  }

  /** A new worker with its handlers attached. */
  private start(): ScanWorker {
    const w = this.spawn();
    w.on('message', (m: any) => {
      // A result is kept and sent with the dismissals applied; progress and failures pass through as they are.
      if (m?.type === 'result') { this.raw = { rows: m.rows, files: m.files, unread: m.unread, at: m.at }; this.republish(); }
      else { this.emit(m); }
    });
    w.on('error', (e: Error) => { this.log('background tasks scan', e); if (this.worker === w) { this.fail(e.message); } });
    w.on('exit', () => { if (this.worker === w) { this.worker = undefined; } });
    return w;
  }

  /** A dead worker is dropped so the next scan starts a new one, and the listeners are told what happened. */
  private fail(message: string): void { this.worker = undefined; this.emit({ type: 'failed', message }); }

  private republish(): void {
    const r = this.result();
    if (r) { this.emit(r); } // nothing to send before the first scan
  }

  private emit(m: FeedMessage): void {
    // One failing listener (a closed page) must not keep the others from hearing.
    for (const fn of this.listeners) { try { fn(m); } catch (e) { this.log('background tasks update', e); } }
  }
}
