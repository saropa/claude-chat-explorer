/**
 * Decides what to sample for one task row and why a part has no numbers. Pure and free of vscode: the host calls it
 * with a scanned row, the checks call it with stand-in rows. Only facts the scan already established are used (the
 * verified session process, the one matched shell process), so a usage reading can never attach to a process the Kill
 * rules would not accept.
 */
import { UsageRequest, UsageWhy } from './procUsage';

/** The row facts the plan needs. */
export interface UsageRow {
  kind: string; process: string; pid: number; pidState: string; pidIdentity: string; recordedStartAt: number;
  kill?: { state: string };
  killTarget?: { pid: number; startMs: number };
}

/** What to read, and the reasons that stay in the view when a part cannot be read. */
export interface UsagePlan { req: UsageRequest; taskWhy: UsageWhy; sessionWhy: UsageWhy; }

/** Kill states that name why no process matched; each has its own words in the page. */
const TASK_REASONS: readonly UsageWhy[] = ['noMatch', 'ambiguous', 'notVerified', 'noSnapshot', 'noCommand'];

/**
 * The plan for a row.
 * Session: sampled only when the session process is alive and its identity is verified (PID and start time agree with
 * the session file); otherwise the reason is the PID's state, never a guess.
 * Task: a shell task is sampled only when exactly one process tree matched (the same "ready" state the Kill button
 * needs). Agents, monitors and scheduled jobs live inside the Claude process, so they show the session's numbers
 * labelled as shared. Any other shell state keeps its own reason.
 */
export function planUsage(r: UsageRow): UsagePlan {
  const verified = r.process === 'alive' && r.pidIdentity === 'verified' && r.pid > 1;
  // Why the session cannot be sampled: its PID is gone or taken over, or it simply could not be verified.
  const sessionWhy: UsageWhy = verified ? '' : r.pidState === 'exited' ? 'gone' : r.pidState === 'reused' ? 'reused' : 'notVerified';
  const req: UsageRequest = { ownerPid: verified ? r.pid : 0, ownerStartMs: verified ? r.recordedStartAt : 0, rootPid: 0, rootStartMs: 0 };
  if (r.kind !== 'shell') { return { req, taskWhy: 'shared', sessionWhy }; }
  const state = r.kill?.state ?? 'noMatch';
  if (state === 'ready' && verified && r.killTarget && r.killTarget.pid > 1) {
    req.rootPid = r.killTarget.pid; req.rootStartMs = r.killTarget.startMs;
    return { req, taskWhy: '', sessionWhy };
  }
  const why = (TASK_REASONS as readonly string[]).includes(state) ? (state as UsageWhy) : 'noMatch';
  return { req, taskWhy: why, sessionWhy };
}

/** True when the plan has a process to read; false means the reasons alone are the answer and no process is started. */
export const needsSample = (p: UsagePlan): boolean => p.req.ownerPid > 0 || p.req.rootPid > 0;
