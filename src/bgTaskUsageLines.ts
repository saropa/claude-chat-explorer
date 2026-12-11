/**
 * The usage of a background task (CPU, RAM, network connections) as plain text lines. One function serves three
 * callers so they cannot drift apart: the page draws the lines in the task's Details, the host copies them with "Copy
 * details", and the Kill confirmation shows them so the user sees what is being killed.
 *
 * Self-contained on purpose: the page receives this function as source text (like idLines), so it may not use imports
 * or anything outside its own parameters. Types are erased when it is compiled. No vscode import.
 */
export interface UsageText {
  /** 'sampling' while the reading runs, 'failed' with `message`, 'done' with `view`. */
  state: string; message?: string;
  view?: {
    at: number; windowMs: number; cores: number; netError: string; taskWhy: string; sessionWhy: string;
    task?: {
      procs: Array<{ pid: number; name: string; cpuPct?: number; workingSet: number; privateBytes: number; threads: number }>;
      totals: { cpuPct?: number; cpuTimeMs: number; workingSet: number; privateBytes: number; threads: number };
      tcp: Array<{ state: string; laddr: string; lport: number; raddr: string; rport: number; pid: number }>;
      udp: Array<{ laddr: string; lport: number; pid: number }>;
      truncated: boolean;
    };
    session?: {
      proc: { pid: number; name: string; cpuPct?: number; cpuTimeMs: number; workingSet: number; privateBytes: number; threads: number };
      tcpCount: number; udpCount: number; hosts: string[]; hostsMore: number;
    };
  };
}

export function usageLines(
  u: UsageText,
  T: { [k: string]: string },
  fill: (s: string, ...args: Array<string | number>) => string,
): string[] {
  if (u.state === 'sampling') { return [T.useSampling]; }
  // A failed sample is shown in words, never as missing numbers that could be read as zero.
  if (u.state === 'failed' || !u.view) { return [fill(T.useFailed, u.message || '')]; }
  const v = u.view;
  // Sizes in binary units with one decimal: 193.5 MB. Plain numbers, so a copied line reads the same anywhere.
  const bytes = (n: number): string => {
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let x = n, i = 0;
    while (x >= 1024 && i < units.length - 1) { x /= 1024; i++; }
    return (i === 0 ? String(Math.round(x)) : x.toFixed(1)) + ' ' + units[i];
  };
  // Cumulative CPU time as h:mm:ss.s.
  const clock = (ms: number): string => {
    const s = ms / 1000, h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return h + ':' + String(m).padStart(2, '0') + ':' + (sec < 10 ? '0' : '') + sec.toFixed(1);
  };
  // CPU percent is of one core; the machine-wide share divides by the logical processors so both readings are visible.
  const cpu = (pct: number | undefined, timeMs: number): string =>
    pct === undefined ? fill(T.useCpuNA, clock(timeMs)) : fill(T.useCpu, pct.toFixed(1), (pct / v.cores).toFixed(1), v.cores, clock(timeMs));
  const out: string[] = [];
  // Reason words for a part without numbers; an unknown reason falls back to a generic line, never to blank.
  const why = (k: string): string => T['useWhy_' + k] || fill(T.useWhyOther, k);
  let anyProcess = false;

  // ---- The task itself ----
  if (v.task) {
    anyProcess = true;
    const t = v.task;
    out.push(fill(T.useTaskHead, t.procs.length, v.windowMs));
    out.push(cpu(t.totals.cpuPct, t.totals.cpuTimeMs));
    out.push(fill(T.useRam, bytes(t.totals.workingSet), bytes(t.totals.privateBytes), t.totals.threads));
    // One line per process only when there is more than one; capped so a large tree stays readable.
    const SHOW_PROCS = 8;
    if (t.procs.length > 1) {
      t.procs.slice(0, SHOW_PROCS).forEach((p) => out.push(fill(T.useProc, p.name, p.pid, p.cpuPct === undefined ? T.useNA : p.cpuPct.toFixed(1) + '%', bytes(p.workingSet), p.threads)));
      if (t.procs.length > SHOW_PROCS) { out.push(fill(T.useMore, t.procs.length - SHOW_PROCS)); }
    }
    // Connections: a read failure is reported as such, an empty list as "none"; the two are never confused.
    if (v.netError) { out.push(fill(T.useConnErr, v.netError)); }
    else if (!t.tcp.length && !t.udp.length) { out.push(T.useConnNone); }
    else {
      out.push(fill(T.useConnHead, t.tcp.length, t.udp.length) + (t.truncated ? ' ' + T.useConnCut : ''));
      const SHOW_CONNS = 12;
      const rows = [
        ...t.tcp.map((c) => fill(T.useTcp, c.state, c.laddr, c.lport, c.raddr, c.rport, c.pid)),
        ...t.udp.map((c) => fill(T.useUdp, c.laddr, c.lport, c.pid)),
      ];
      rows.slice(0, SHOW_CONNS).forEach((x) => out.push(x));
      if (rows.length > SHOW_CONNS) { out.push(fill(T.useMore, rows.length - SHOW_CONNS)); }
    }
  } else if (v.taskWhy === 'shared') {
    // Agents, monitors and scheduled jobs run inside the Claude process: its numbers are theirs and everyone else's.
    out.push(T.useTaskShared);
  } else {
    out.push(fill(T.useTaskNone, why(v.taskWhy)));
  }

  // ---- The Claude process of the session ----
  if (v.session) {
    anyProcess = true;
    const s = v.session;
    out.push(fill(v.taskWhy === 'shared' ? T.useSessionHeadShared : T.useSessionHead, s.proc.name, s.proc.pid));
    out.push(cpu(s.proc.cpuPct, s.proc.cpuTimeMs));
    out.push(fill(T.useRam, bytes(s.proc.workingSet), bytes(s.proc.privateBytes), s.proc.threads));
    if (v.netError) { out.push(fill(T.useConnErr, v.netError)); }
    else if (!s.tcpCount && !s.udpCount) { out.push(T.useConnNone); }
    else {
      // Mostly API traffic: a count and the remote hosts, not every connection.
      out.push(fill(T.useSessionConns, s.tcpCount, s.udpCount, s.hosts.length + s.hostsMore));
      if (s.hosts.length) { out.push(fill(T.useHosts, s.hosts.join(', ') + (s.hostsMore ? ' ' + fill(T.useMoreHosts, s.hostsMore) : ''))); }
    }
  } else {
    out.push(fill(T.useSessionNone, why(v.sessionWhy)));
  }

  // Stated once, plainly: Windows gives no per-process byte counts without administrator rights.
  if (anyProcess) { out.push(T.useBytes); }
  if (v.at > 0) { out.push(fill(T.useSampledAt, new Date(v.at).toLocaleTimeString())); }
  return out;
}
