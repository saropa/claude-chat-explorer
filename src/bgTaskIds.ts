/**
 * The system identifiers of a background task, as plain text lines: task id, session id, session PID and its state,
 * subagent ids, output or log file and transcript path. One function serves two callers: the page draws the lines in a
 * selectable detail block, and the host copies the same lines for "Copy details", so the two cannot drift apart.
 *
 * Self-contained on purpose: the page receives this function as source text (like msgFill), so it may not use imports
 * or anything outside its own parameters. No vscode import.
 */
export function idLines(
  r: { id: string; kind: string; session: string; pid: number; pidState: string; agentId: string; ownerId: string; outFile: string; transcript: string },
  T: { [k: string]: string },
  fill: (s: string, ...args: Array<string | number>) => string,
): string[] {
  const out: string[] = [fill(T.idsTask, r.id), fill(T.idsSession, r.session)];
  // The PID comes from the session file only; when none names one it is said so, never guessed.
  out.push(r.pidState === 'running' ? fill(T.idsPidRunning, r.pid) : r.pidState === 'exited' ? fill(T.idsPidExited, r.pid) : T.idsPidNone);
  // A shell's own operating system PID is not in any log, so that is stated rather than invented.
  if (r.kind === 'shell') { out.push(T.idsShellPid); }
  if (r.agentId) { out.push(fill(T.idsAgent, r.agentId)); }
  if (r.ownerId) { out.push(fill(T.idsOwner, r.ownerId)); }
  // The same field holds a shell's output file and an agent's log file; the label follows the kind.
  if (r.outFile) { out.push(fill(r.kind === 'agent' ? T.idsLog : T.idsOutput, r.outFile)); }
  if (r.transcript) { out.push(fill(T.idsTranscript, r.transcript)); }
  return out;
}
