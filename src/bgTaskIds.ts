/**
 * The system identifiers of a background task, as plain text lines: task id, session id, session PID and its state,
 * subagent ids, output or log file and transcript path. One function serves two callers: the page draws the lines in a
 * selectable detail block, and the host copies the same lines for "Copy details", so the two cannot drift apart.
 *
 * Self-contained on purpose: the page receives this function as source text (like msgFill), so it may not use imports
 * or anything outside its own parameters. No vscode import.
 */
export function idLines(
  r: {
    id: string; kind: string; session: string; pid: number; pidState: string; pidIdentity: string; process: string; startedAt: number;
    recordedStartAt: number; actualStartAt: number; procStartAt: number; outMissing: boolean; agentId: string; ownerId: string; outFile: string; transcript: string;
    killTarget?: { pid: number; name: string };
  },
  T: { [k: string]: string },
  fill: (s: string, ...args: Array<string | number>) => string,
): string[] {
  // Local date and time, so the user can compare with a clock; 'unknown' when a time was not recorded.
  const when = (ms: number): string => (ms > 0 ? new Date(ms).toLocaleString() : T.idsTimeUnknown);
  const out: string[] = [fill(T.idsTask, r.id), fill(T.idsSession, r.session)];
  // The PID comes from the session file only; when none names one it is said so, never guessed. A PID that is alive is
  // not proof by itself: the line says whether it is the process the file recorded, and whether it could have started the task.
  if (r.pidState === 'running') {
    out.push(fill(r.process === 'earlier' ? T.idsPidEarlier : r.pidIdentity === 'verified' ? T.idsPidRunning : T.idsPidUnverified, r.pid));
  } else if (r.pidState === 'reused') { out.push(fill(T.idsPidReused, r.pid, when(r.actualStartAt), when(r.recordedStartAt))); }
  else if (r.pidState === 'exited') { out.push(fill(T.idsPidExited, r.pid)); }
  else { out.push(T.idsPidNone); }
  // The two times that decide whether the session process could own the task: shown so the verdict can be checked by hand.
  if (r.pidState === 'running' || r.pidState === 'exited') {
    const start = r.procStartAt;
    if (start > 0) { out.push(fill(r.process === 'earlier' ? T.idsTimesEarlier : T.idsTimes, when(r.startedAt), when(start))); }
  }
  // A matched process is the proof that a shell runs; without one, the shell's OS PID stays unknown rather than guessed.
  if (r.kind === 'shell') { out.push(r.killTarget ? fill(T.idsShellPid, r.killTarget.pid, r.killTarget.name) : T.idsShellPidNone); }
  if (r.agentId) { out.push(fill(T.idsAgent, r.agentId)); }
  if (r.ownerId) { out.push(fill(T.idsOwner, r.ownerId)); }
  // The same field holds a shell's output file and an agent's log file; the label follows the kind.
  if (r.outFile) { out.push(fill(r.kind === 'agent' ? T.idsLog : r.outMissing ? T.idsOutputMissing : T.idsOutput, r.outFile)); }
  if (r.transcript) { out.push(fill(T.idsTranscript, r.transcript)); }
  return out;
}
