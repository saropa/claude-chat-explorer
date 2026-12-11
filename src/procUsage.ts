/**
 * CPU, memory and network connections of one background task's process tree and of the Claude process that owns it.
 * Everything here is read-only and needs no administrator rights: one PowerShell run reads the process list twice a
 * short interval apart (CPU percent is the change in kernel+user time over the real elapsed time, never a guess from one
 * reading) and lists the TCP connections and UDP endpoints owned by those processes. Nothing is polled: a caller asks
 * once per user action. Byte counts per process are not available on Windows without administrator rights or event
 * tracing, so none are produced and none are invented.
 *
 * No vscode import: the checks pass a stand-in runner and raw output, and the page text lives in bgTaskUsageLines.ts.
 */
import { filetimeToMs, RunFn, runProgram, START_TOLERANCE_MS } from './procInfo';

/** Most processes sampled per request: a runaway tree cannot make the sample large or slow. */
export const MAX_TREE_PROCS = 64;
/** Most connections of each kind read per request, for the same reason. The view says when the list was cut. */
export const MAX_CONNS = 300;
/** Pause between the two process readings: long enough to measure a CPU change, short enough to feel immediate. */
export const SAMPLE_WINDOW_MS = 600;
/** Most remote hosts named for the session process, whose connections are mostly API traffic and can be many. */
export const MAX_HOSTS = 8;
/** One 100 ns CPU time tick expressed in milliseconds: kernel and user times come in 100 ns units. */
const TICKS_PER_MS = 10000;

/** Who to sample. A PID of 0 means "none": the owner for a session that is not verified, the root for a task with no matched process. */
export interface UsageRequest {
  ownerPid: number; ownerStartMs: number;
  rootPid: number; rootStartMs: number;
}

/** What one process was doing over the sample window. `cpuPct` is percent of ONE core (it can pass 100); undefined when it cannot be computed. */
export interface ProcUsage {
  pid: number; ppid: number; name: string; startMs: number;
  cpuPct: number | undefined; cpuTimeMs: number; workingSet: number; privateBytes: number; threads: number;
}
/** One TCP connection or UDP endpoint (UDP has no state and no remote address). */
export interface Conn { proto: 'TCP' | 'UDP'; state: string; laddr: string; lport: number; raddr: string; rport: number; pid: number; }

/** The task's process tree: every process, the sums, and the connections the tree owns. */
export interface TaskUsage {
  procs: ProcUsage[];
  totals: { cpuPct: number | undefined; cpuTimeMs: number; workingSet: number; privateBytes: number; threads: number };
  tcp: Conn[]; udp: Conn[];
  /** The connection list hit its cap, so there are more than shown. */
  truncated: boolean;
}
/** The Claude process of the session: numbers plus a summary of its connections (the list can be long). */
export interface SessionUsage { proc: ProcUsage; tcpCount: number; udpCount: number; hosts: string[]; hostsMore: number; }

/** Why a part has no numbers. 'shared' is not a failure: the task runs inside the session process. */
export type UsageWhy = '' | 'shared' | 'noMatch' | 'ambiguous' | 'notVerified' | 'noSnapshot' | 'noCommand' | 'changed' | 'gone' | 'reused';

/** Everything shown for one task. Plain data (JSON-safe) so the host can send it to the page unchanged. */
export interface UsageView {
  at: number; windowMs: number; cores: number;
  /** Set when the connection list could not be read; the CPU and memory numbers are still valid. */
  netError: string;
  task?: TaskUsage; taskWhy: UsageWhy;
  session?: SessionUsage; sessionWhy: UsageWhy;
}

/** The result of asking for a sample: a view, or a reason the page shows in words. Never throws. */
export type UsageResult = { ok: true; view: UsageView } | { ok: false; reason: 'platform' | 'parse' | 'error'; detail: string };

/** What the PowerShell script prints, after parsing and before the numbers are derived. */
export interface RawUsage {
  ms: number; cores: number; ne: string;
  procs: Array<{ p: number; pp: number; n: string; s: string; k0: number; u0: number; k1: number; u1: number; ws: number; pv: number; th: number }>;
  tcp: Array<{ p: number; st: string; la: string; lp: number; ra: string; rp: number }>;
  udp: Array<{ p: number; la: string; lp: number }>;
}

/**
 * The script. The two PIDs are numbers checked to be integers before they are placed in the text, so nothing else can
 * enter it. It reads the process list, walks the children of the root (capped), waits the window, reads the list again,
 * then lists connections owned by exactly those processes. Get-NetTCPConnection and Get-NetUDPEndpoint only read and
 * need no administrator rights. A failure to read connections is reported in `ne` instead of failing the whole sample.
 */
export function usageScript(ownerPid: number, rootPid: number): string {
  const o = Number.isInteger(ownerPid) && ownerPid > 0 ? ownerPid : 0;
  const r = Number.isInteger(rootPid) && rootPid > 0 ? rootPid : 0;
  return `$ErrorActionPreference='Stop';$owner=${o};$root=${r}
$all1=@(Get-CimInstance Win32_Process);$sw=[Diagnostics.Stopwatch]::StartNew();$t0=$sw.ElapsedMilliseconds
$by=@{};$kids=@{}
foreach($p in $all1){$by[[int]$p.ProcessId]=$p;$pp=[int]$p.ParentProcessId;if(-not $kids.ContainsKey($pp)){$kids[$pp]=New-Object System.Collections.Generic.List[int]};$kids[$pp].Add([int]$p.ProcessId)}
$ids=New-Object System.Collections.Generic.List[int];$seen=New-Object System.Collections.Generic.HashSet[int]
if($owner -gt 0 -and $by.ContainsKey($owner)){[void]$ids.Add($owner);[void]$seen.Add($owner)}
if($root -gt 0 -and $by.ContainsKey($root)){$q=New-Object System.Collections.Generic.Queue[int];$q.Enqueue($root);[void]$seen.Add($root)
while($q.Count -gt 0 -and $ids.Count -lt ${MAX_TREE_PROCS}){$c=$q.Dequeue();[void]$ids.Add($c);if($kids.ContainsKey($c)){foreach($k in $kids[$c]){if($seen.Add($k)){$q.Enqueue($k)}}}}}
$set=New-Object System.Collections.Generic.HashSet[int];foreach($i in $ids){[void]$set.Add($i)}
Start-Sleep -Milliseconds ${SAMPLE_WINDOW_MS}
$all2=@(Get-CimInstance Win32_Process);$t1=$sw.ElapsedMilliseconds
$by2=@{};foreach($p in $all2){$by2[[int]$p.ProcessId]=$p}
$procs=@(foreach($i in $ids){$a=$by[$i];$b=$by2[$i];[pscustomobject]@{p=$i;pp=[int]$a.ParentProcessId;n=[string]$a.Name;s=$(if($a.CreationDate){[string]$a.CreationDate.ToFileTimeUtc()}else{'0'});k0=[double]$a.KernelModeTime;u0=[double]$a.UserModeTime;k1=$(if($b){[double]$b.KernelModeTime}else{-1});u1=$(if($b){[double]$b.UserModeTime}else{-1});ws=[double]$a.WorkingSetSize;pv=[double]$a.PrivatePageCount;th=[int]$a.ThreadCount}})
$ne='';$tcp=@();$udp=@()
try{$tcp=@(Get-NetTCPConnection -ErrorAction Stop|Where-Object{$set.Contains([int]$_.OwningProcess)}|Select-Object -First ${MAX_CONNS}|ForEach-Object{[pscustomobject]@{p=[int]$_.OwningProcess;st=[string]$_.State;la=[string]$_.LocalAddress;lp=[int]$_.LocalPort;ra=[string]$_.RemoteAddress;rp=[int]$_.RemotePort}})}catch{$ne=$_.Exception.Message}
try{$udp=@(Get-NetUDPEndpoint -ErrorAction Stop|Where-Object{$set.Contains([int]$_.OwningProcess)}|Select-Object -First ${MAX_CONNS}|ForEach-Object{[pscustomobject]@{p=[int]$_.OwningProcess;la=[string]$_.LocalAddress;lp=[int]$_.LocalPort}})}catch{if(-not $ne){$ne=$_.Exception.Message}}
[pscustomobject]@{ms=[double]($t1-$t0);cores=[int][Environment]::ProcessorCount;procs=$procs;tcp=$tcp;udp=$udp;ne=$ne}|ConvertTo-Json -Compress -Depth 4`;
}

/** PowerShell prints a one-item array as a bare object; both shapes become a list. Anything else is an empty list. */
const asList = (v: unknown): Array<Record<string, unknown>> =>
  Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : v && typeof v === 'object' ? [v as Record<string, unknown>] : [];
/** A finite number or the fallback: a missing or malformed field never becomes NaN in the arithmetic below. */
const num = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** Parses the script's JSON; undefined when it is not the expected shape (the caller shows a visible failure). */
export function parseUsage(json: string): RawUsage | undefined {
  let a: unknown;
  try { a = JSON.parse(json); } catch { return undefined; }
  if (!a || typeof a !== 'object') { return undefined; }
  const o = a as Record<string, unknown>;
  // Without the elapsed time a CPU percent cannot be computed honestly, so the sample is rejected rather than guessed.
  if (typeof o.ms !== 'number') { return undefined; }
  return {
    ms: o.ms, cores: Math.max(1, num(o.cores, 1)), ne: typeof o.ne === 'string' ? o.ne : '',
    procs: asList(o.procs).map((x) => ({ p: num(x.p), pp: num(x.pp), n: String(x.n ?? ''), s: String(x.s ?? '0'), k0: num(x.k0), u0: num(x.u0), k1: num(x.k1, -1), u1: num(x.u1, -1), ws: num(x.ws), pv: num(x.pv), th: num(x.th) })).filter((x) => x.p > 0),
    tcp: asList(o.tcp).map((x) => ({ p: num(x.p), st: String(x.st ?? ''), la: String(x.la ?? ''), lp: num(x.lp), ra: String(x.ra ?? ''), rp: num(x.rp) })),
    udp: asList(o.udp).map((x) => ({ p: num(x.p), la: String(x.la ?? ''), lp: num(x.lp) })),
  };
}

/**
 * Percent of one core used over the window: the change in kernel+user time (100 ns ticks) divided by the real elapsed
 * time. undefined when the process ended before the second reading, the counters went backwards, or no time passed:
 * a number that cannot be computed is never shown.
 */
export function cpuPercent(k0: number, u0: number, k1: number, u1: number, elapsedMs: number): number | undefined {
  if (k1 < 0 || u1 < 0 || !(elapsedMs > 0)) { return undefined; }
  const delta = (k1 + u1) - (k0 + u0);
  if (delta < 0) { return undefined; }
  return Math.round((delta / (elapsedMs * TICKS_PER_MS)) * 1000) / 10; // one decimal
}

/** One raw process to its derived numbers. Cumulative CPU uses the later reading when there is one. */
function procOf(x: RawUsage['procs'][number], ms: number): ProcUsage {
  return {
    pid: x.p, ppid: x.pp, name: x.n, startMs: filetimeToMs(x.s) ?? 0,
    cpuPct: cpuPercent(x.k0, x.u0, x.k1, x.u1, ms),
    cpuTimeMs: Math.round((x.k1 >= 0 && x.u1 >= 0 ? x.k1 + x.u1 : x.k0 + x.u0) / TICKS_PER_MS),
    workingSet: x.ws, privateBytes: x.pv, threads: x.th,
  };
}

/** True when a connection has a real remote end (not unbound, not the unspecified address): only those name a host. */
const hasRemote = (c: { ra: string }): boolean => !!c.ra && c.ra !== '0.0.0.0' && c.ra !== '::' && c.ra !== '::0';

/**
 * Turns the raw readings into what is shown. Pure: every check drives it with stand-in data. Identity is rechecked
 * against the readings themselves: a PID whose start time differs from the one the scan matched is a different process
 * now, so it gets no numbers ('changed') rather than someone else's.
 */
export function buildView(raw: RawUsage, req: UsageRequest, at: number, taskWhy: UsageWhy, sessionWhy: UsageWhy): UsageView {
  const procs = raw.procs.map((x) => procOf(x, raw.ms));
  const view: UsageView = { at, windowMs: Math.round(raw.ms), cores: raw.cores, netError: raw.ne, taskWhy, sessionWhy };
  const sameStart = (p: ProcUsage, want: number): boolean => want <= 0 || (p.startMs > 0 && Math.abs(p.startMs - want) <= START_TOLERANCE_MS);

  if (req.ownerPid > 0) {
    const owner = procs.find((p) => p.pid === req.ownerPid);
    if (!owner) { view.sessionWhy = 'gone'; }
    else if (!sameStart(owner, req.ownerStartMs)) { view.sessionWhy = 'reused'; }
    else {
      // The session's connections are mostly API traffic and can be many: a count plus the distinct remote hosts.
      const mine = raw.tcp.filter((c) => c.p === owner.pid);
      const hosts = [...new Set(mine.filter(hasRemote).map((c) => c.ra))];
      view.session = { proc: owner, tcpCount: mine.length, udpCount: raw.udp.filter((c) => c.p === owner.pid).length, hosts: hosts.slice(0, MAX_HOSTS), hostsMore: Math.max(0, hosts.length - MAX_HOSTS) };
      view.sessionWhy = '';
    }
  }

  if (req.rootPid > 0) {
    const root = procs.find((p) => p.pid === req.rootPid);
    if (!root) { view.taskWhy = 'gone'; }
    else if (!sameStart(root, req.rootStartMs)) { view.taskWhy = 'changed'; }
    else {
      // The tree: the root and what it started. A child older than the root is a reused parent link, not a real child.
      const tree = procs.filter((p) => p.pid !== req.ownerPid && (p.pid === root.pid || (p.startMs > 0 && p.startMs >= root.startMs - START_TOLERANCE_MS)));
      const inTree = new Set(tree.map((p) => p.pid));
      const tcp: Conn[] = raw.tcp.filter((c) => inTree.has(c.p)).map((c) => ({ proto: 'TCP', state: c.st, laddr: c.la, lport: c.lp, raddr: c.ra, rport: c.rp, pid: c.p }));
      const udp: Conn[] = raw.udp.filter((c) => inTree.has(c.p)).map((c) => ({ proto: 'UDP', state: '', laddr: c.la, lport: c.lp, raddr: '', rport: 0, pid: c.p }));
      const measurable = tree.filter((p) => p.cpuPct !== undefined);
      view.task = {
        procs: tree,
        // The sum covers only processes whose CPU could be measured; when none could, there is no total to show.
        totals: {
          cpuPct: measurable.length ? Math.round(measurable.reduce((s, p) => s + (p.cpuPct ?? 0), 0) * 10) / 10 : undefined,
          cpuTimeMs: tree.reduce((s, p) => s + p.cpuTimeMs, 0), workingSet: tree.reduce((s, p) => s + p.workingSet, 0),
          privateBytes: tree.reduce((s, p) => s + p.privateBytes, 0), threads: tree.reduce((s, p) => s + p.threads, 0),
        },
        tcp, udp, truncated: raw.tcp.length >= MAX_CONNS || raw.udp.length >= MAX_CONNS,
      };
      view.taskWhy = '';
    }
  }
  return view;
}

/**
 * One bounded PowerShell run, then the view. Never throws: a failure comes back as a reason and detail the caller shows.
 * `platform` and `run` are injectable so the checks never start a real process.
 */
export async function sampleUsage(req: UsageRequest, taskWhy: UsageWhy, sessionWhy: UsageWhy, run: RunFn = runProgram, platform: string = process.platform, now: () => number = Date.now): Promise<UsageResult> {
  // Process and connection tables of other systems differ: say so instead of showing numbers of unknown meaning.
  if (platform !== 'win32') { return { ok: false, reason: 'platform', detail: platform }; }
  let out: string;
  try {
    out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', usageScript(req.ownerPid, req.rootPid)]);
  } catch (e) { return { ok: false, reason: 'error', detail: String((e as Error)?.message ?? e).slice(0, 300) }; }
  const raw = parseUsage(out);
  if (!raw) { return { ok: false, reason: 'parse', detail: '' }; }
  return { ok: true, view: buildView(raw, req, now(), taskWhy, sessionWhy) };
}

/**
 * The view for a task that has nothing to sample (no verified session, no matched process): the reasons only, built
 * without starting a process.
 */
export function staticView(taskWhy: UsageWhy, sessionWhy: UsageWhy, at: number): UsageView {
  return { at, windowMs: 0, cores: 1, netError: '', taskWhy, sessionWhy };
}
