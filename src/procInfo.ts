/**
 * Facts about operating system processes, used to tell whether the process named by a Claude Code session file is the
 * one that file was written for, and to find the shell processes a session launched. No vscode import: it runs in the
 * scan worker and in the checks, which pass stand-ins instead of the real PowerShell call.
 *
 * Windows only. Elsewhere the snapshot is unavailable, and every caller treats "no snapshot" as "cannot verify" rather
 * than as "dead", so nothing is ever called dead on missing evidence.
 */
import { execFile } from 'child_process';

/** One process as read from the operating system. `startMs` is 0 when the system did not report a start time. */
export interface ProcEntry { pid: number; ppid: number; name: string; cmd: string; startMs: number; }
/** Every process at one moment, by PID. */
export type ProcSnapshot = Map<number, ProcEntry>;
/** Runs a program and returns what it printed; rejects on failure. The real one is execFile, the checks pass a stand-in. */
export type RunFn = (file: string, args: string[]) => Promise<string>;

/** Windows FILETIME ticks (100 ns since 1601) to Unix milliseconds. */
const FILETIME_EPOCH_MS = 11644473600000;
/** A recorded start time and the real one differ by less than this when they describe the same process. */
export const START_TOLERANCE_MS = 5000;
/** Longest wait for the process list: it takes about a third of a second normally. */
const SNAPSHOT_TIMEOUT_MS = 20000;
/** Process list output cap; a few hundred processes with long command lines stay far below it. */
const SNAPSHOT_MAX_BYTES = 64 * 1024 * 1024;

/**
 * The start time Claude Code recorded in a session file (`procStart`: a FILETIME as a decimal string), as Unix ms.
 * undefined for anything that is not a plausible FILETIME, so a different format on another platform never produces a
 * wrong time that would later look like a mismatch.
 */
export function filetimeToMs(v: unknown): number | undefined {
  if (typeof v !== 'string' && typeof v !== 'number') { return undefined; }
  const s = String(v);
  if (!/^\d{17,19}$/.test(s)) { return undefined; }
  const ms = Number(BigInt(s) / 10000n) - FILETIME_EPOCH_MS;
  // Between the years 2000 and 2200: anything else is not a process start time.
  return ms > 946684800000 && ms < 7258118400000 ? ms : undefined;
}

/** PowerShell that prints every process as one compact JSON array: pid, parent, name, command line, start as FILETIME. */
const SNAPSHOT_SCRIPT = '@(Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ p = [int]$_.ProcessId; pp = [int]$_.ParentProcessId; n = [string]$_.Name; c = [string]$_.CommandLine; s = $(if ($_.CreationDate) { [string]$_.CreationDate.ToFileTimeUtc() } else { "0" }) } }) | ConvertTo-Json -Compress';

/** Turns the script's JSON into a snapshot; undefined when it is not the expected shape (so the caller treats it as unavailable). */
export function parseSnapshot(json: string): ProcSnapshot | undefined {
  let a: unknown;
  try { a = JSON.parse(json); } catch { return undefined; }
  const list = Array.isArray(a) ? a : a && typeof a === 'object' ? [a] : undefined; // one process alone is printed as an object, not an array
  if (!list) { return undefined; }
  const out: ProcSnapshot = new Map();
  for (const x of list as Array<{ p?: unknown; pp?: unknown; n?: unknown; c?: unknown; s?: unknown }>) {
    if (typeof x?.p !== 'number') { continue; }
    out.set(x.p, { pid: x.p, ppid: typeof x.pp === 'number' ? x.pp : 0, name: String(x.n ?? ''), cmd: String(x.c ?? ''), startMs: filetimeToMs(x.s) ?? 0 });
  }
  return out.size ? out : undefined; // an empty list cannot be a real machine: treat as a failed read
}

/** The real runner: no shell, no window, bounded time and output. */
export const runProgram: RunFn = (file, args) => new Promise((resolve, reject) => {
  execFile(file, args, { windowsHide: true, timeout: SNAPSHOT_TIMEOUT_MS, maxBuffer: SNAPSHOT_MAX_BYTES, encoding: 'utf8' }, (e, stdout) => (e ? reject(e) : resolve(stdout)));
});

/**
 * Every process now, or undefined when this is not Windows or the read failed. Never throws and never logs: command
 * lines can hold secrets, and a failure only means "cannot verify".
 */
export async function takeSnapshot(run: RunFn = runProgram, platform: string = process.platform): Promise<ProcSnapshot | undefined> {
  if (platform !== 'win32') { return undefined; }
  try { return parseSnapshot(await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SNAPSHOT_SCRIPT])); } catch { return undefined; }
}

/** Was the PID taken over by another process? `unverified`: nothing to compare (no snapshot, or no recorded start). */
export type Identity = 'verified' | 'reused' | 'gone' | 'unverified';

/**
 * Does the process now holding `pid` match the one the session file was written for? The recorded start (`procStart`)
 * and the real start time are compared: Windows hands a PID to a new process after the old one exits, and after a
 * restart the old session file still names it, so the PID alone proves nothing.
 */
export function identityOf(snap: ProcSnapshot | undefined, pid: number, recordedStartMs: number | undefined): { identity: Identity; actualStartMs: number } {
  if (!snap) { return { identity: 'unverified', actualStartMs: 0 }; }
  const p = snap.get(pid);
  if (!p) { return { identity: 'gone', actualStartMs: 0 }; }
  if (!p.startMs || recordedStartMs === undefined) { return { identity: 'unverified', actualStartMs: p.startMs }; }
  return { identity: Math.abs(p.startMs - recordedStartMs) <= START_TOLERANCE_MS ? 'verified' : 'reused', actualStartMs: p.startMs };
}

/**
 * Every process below `rootPid`, nearest first. A parent link counts only when the parent started no later than its
 * child (plus tolerance): PIDs are reused, so a child whose recorded parent PID now belongs to a younger process is not
 * really below it. Bounded and cycle-safe. The root itself is never included.
 */
export function descendants(snap: ProcSnapshot, rootPid: number): ProcEntry[] {
  const kids = new Map<number, ProcEntry[]>();
  for (const p of snap.values()) {
    const parent = snap.get(p.ppid);
    if (!parent || p.pid === p.ppid) { continue; }
    if (parent.startMs && p.startMs && parent.startMs > p.startMs + START_TOLERANCE_MS) { continue; } // PID reuse: not its real parent
    kids.set(p.ppid, [...(kids.get(p.ppid) ?? []), p]);
  }
  const out: ProcEntry[] = [], seen = new Set<number>([rootPid]);
  let level = kids.get(rootPid) ?? [];
  for (let depth = 0; level.length && depth < 32; depth++) {
    const next: ProcEntry[] = [];
    for (const p of level) {
      if (seen.has(p.pid)) { continue; }
      seen.add(p.pid);
      out.push(p);
      next.push(...(kids.get(p.pid) ?? []));
    }
    level = next;
  }
  return out;
}
