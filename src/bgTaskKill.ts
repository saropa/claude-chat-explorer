/**
 * Finds the one operating system process behind a background shell task, and ends it with its children.
 *
 * Why this is strict: a shell's OS PID is not in any log, so the process is found by evidence, and ending the wrong
 * process is far worse than offering no button. A process is a target only when ALL of these hold:
 *   - it is a descendant of the session's Claude process, and that process was verified (PID and start time match what
 *     the session file recorded, see procInfo.identityOf);
 *   - its command line contains the task's command text;
 *   - it started at or after the task's launch (a small tolerance covers the log being written just after the start).
 * Exactly one such process tree must exist. Zero or several: no target. Never matched by name alone, and the Claude
 * process itself and anything outside its descendants can never be a target. No vscode import: the checks drive it with
 * stand-ins, and nothing here runs a command except through the injected runner.
 */
import { descendants, identityOf, ProcEntry, ProcSnapshot, RunFn } from './procInfo';

/** The process may start slightly before the log line that records the launch (the result is written after the start). */
export const LAUNCH_SLACK_MS = 10000;
/** Fewest characters of the command a command line must contain: a shorter text matches too many processes to be evidence. */
const MIN_CMD_CHARS = 12;
/** Most characters of the command compared. The stored command is cut at a few hundred characters, so only its start is reliable. */
const CMD_PREFIX_CHARS = 120;
/** How long, and how often, the end of the process is checked after taskkill returns. */
const RECHECK_TRIES = 4;
const RECHECK_WAIT_MS = 400;

/** Why a task has, or has not, a kill target. */
export type KillState = 'ready' | 'notShell' | 'notVerified' | 'noSnapshot' | 'noCommand' | 'noMatch' | 'ambiguous';
/** Kill facts of one task row: `pids` holds the matched processes (the tree root first) when `ready`, and the candidate roots when `ambiguous`. */
export interface KillInfo { state: KillState; pids: number[]; }

/** What the matcher needs from a task row. */
export interface KillQuery {
  kind: string;
  /** The owning session's Claude PID, its recorded start (procStart as ms; 0 unknown) and whether identity was verified. */
  pid: number; recordedStartMs: number; verified: boolean;
  /** Only a task that is verified alive may be killed. */
  alive: boolean;
  cmd: string; startedAt: number;
}

/** The kill query of a scanned row: the same facts the scan used, so the host re-checks with exactly the rules that offered the button. */
export function queryOf(r: { kind: string; pid: number; recordedStartAt: number; pidIdentity: string; process: string; deadness: string; cmd: string; startedAt: number }): KillQuery {
  const alive = r.process === 'alive' && r.pidIdentity === 'verified';
  return { kind: r.kind, pid: r.pid, recordedStartMs: r.recordedStartAt, verified: alive, alive, cmd: r.cmd, startedAt: r.startedAt };
}

/** The text compared: lower case with every space, quote and backslash dropped, because the shell re-quotes a command when it starts it. */
export const normalize = (s: string): string => s.toLowerCase().replace(/[\s'"`\\^]+/g, '');

/** Result of looking for a target: its state, and the processes when exactly one tree matched. */
export interface Found { info: KillInfo; root?: ProcEntry; matched: ProcEntry[]; }

/**
 * Looks for the one process tree of a shell task. Pure: the snapshot is passed in. `matched` lists every process of the
 * tree that carries the command text (the root is the one nearest the Claude process).
 */
export function findTarget(snap: ProcSnapshot | undefined, q: KillQuery): Found {
  const none = (state: KillState, pids: number[] = [], matched: ProcEntry[] = []): Found => ({ info: { state, pids }, matched });
  // Agents, monitors and scheduled jobs live inside the Claude process: there is nothing outside it to end.
  if (q.kind !== 'shell') { return none('notShell'); }
  if (!snap) { return none('noSnapshot'); }
  // Without a verified owner there is no descendant chain to trust (the PID may belong to something unrelated now).
  if (!q.alive || !q.verified || q.pid < 2) { return none('notVerified'); }
  const owner = identityOf(snap, q.pid, q.recordedStartMs || undefined);
  if (owner.identity !== 'verified') { return none('notVerified'); }
  const want = normalize(q.cmd).slice(0, CMD_PREFIX_CHARS);
  if (want.length < MIN_CMD_CHARS) { return none('noCommand'); }
  const matched = descendants(snap, q.pid).filter((p) =>
    p.pid !== q.pid && p.startMs > 0 && p.startMs >= q.startedAt - LAUNCH_SLACK_MS && normalize(p.cmd).includes(want));
  if (!matched.length) { return none('noMatch'); }
  // A shell and the subshell it starts both carry the command: they are one tree, so only the topmost match is a root.
  const ids = new Set(matched.map((p) => p.pid));
  const hasMatchedAncestor = (p: ProcEntry): boolean => {
    for (let cur = snap.get(p.ppid), n = 0; cur && cur.pid !== q.pid && n < 32; cur = snap.get(cur.ppid), n++) { if (ids.has(cur.pid)) { return true; } }
    return false;
  };
  const roots = matched.filter((p) => !hasMatchedAncestor(p));
  if (roots.length !== 1) { return none('ambiguous', roots.map((p) => p.pid), matched); }
  return { info: { state: 'ready', pids: [roots[0].pid, ...matched.filter((p) => p !== roots[0]).map((p) => p.pid)] }, root: roots[0], matched };
}

/** The exact arguments of the kill: this PID and its children, forced. No shell, so nothing in them is interpreted. */
export const killArgs = (pid: number): string[] => ['/PID', String(Math.trunc(pid)), '/T', '/F'];

/** Result of an attempt, for the host to show. `changed`: the processes no longer match what was confirmed, so nothing was ended. */
export type KillResult =
  | { ok: true; ended: number[] }
  | { ok: false; reason: 'noSnapshot' | 'changed' | 'failed' | 'stillRunning'; detail: string };

export interface KillDeps {
  run: RunFn;
  snapshot: () => Promise<ProcSnapshot | undefined>;
  wait?: (ms: number) => Promise<void>;
}

/**
 * Ends the confirmed tree. The processes are looked up again first: the confirmation can sit open for a while, and
 * the target must still be the same process (same PID and same start time) and still match every rule, or nothing is
 * ended. Afterwards the process list is read again to confirm the root is gone.
 */
export async function killConfirmed(q: KillQuery, confirmed: { pid: number; startMs: number }, d: KillDeps): Promise<KillResult> {
  const wait = d.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = await d.snapshot();
  if (!now) { return { ok: false, reason: 'noSnapshot', detail: '' }; }
  const f = findTarget(now, q);
  // Same process as confirmed: PIDs are reused, so the start time must match too.
  if (f.info.state !== 'ready' || !f.root || f.root.pid !== confirmed.pid || f.root.startMs !== confirmed.startMs) { return { ok: false, reason: 'changed', detail: f.info.state }; }
  // Last guard, independent of the matcher: never the Claude process, and only something below it.
  if (f.root.pid === q.pid || !descendants(now, q.pid).some((p) => p.pid === f.root!.pid)) { return { ok: false, reason: 'changed', detail: 'notDescendant' }; }
  try { await d.run('taskkill', killArgs(f.root.pid)); } catch (e) { return { ok: false, reason: 'failed', detail: String((e as Error).message ?? e).slice(0, 300) }; }
  for (let i = 0; i < RECHECK_TRIES; i++) {
    const after = await d.snapshot();
    if (!after) { return { ok: false, reason: 'noSnapshot', detail: '' }; }
    const p = after.get(f.root.pid);
    // Gone, or the PID now belongs to a different process (different start time): the target has ended.
    if (!p || p.startMs !== f.root.startMs) { return { ok: true, ended: f.matched.map((m) => m.pid) }; }
    await wait(RECHECK_WAIT_MS);
  }
  return { ok: false, reason: 'stillRunning', detail: String(f.root.pid) };
}
