/**
 * Decides, before a session is opened from the Background Tasks tab, whether it would open with content. No vscode
 * import, so the checks drive it with temporary files.
 *
 * Root cause of the blank sessions: Claude Code opens a session by reading <project folder>/<session id>.jsonl for the
 * window's project. A task row can name a session whose main transcript is gone (only its subagent logs remain, so the
 * task was still found), whose file is empty, or that belongs to another project than the window's. In each case the
 * session opened blank and nothing said why.
 */
import * as fs from 'fs';

export type OpenVerdict =
  | { ok: true }
  | { ok: false; reason: 'missing' | 'empty' | 'otherProject' };

/**
 * `transcript`: the session's main transcript path from the scan. `projectDir`: its project folder name.
 * `windowDirs`: folder names of this window's projects. A missing or empty file can never open with content; another
 * project's session may, so that verdict lets the caller ask instead of refusing.
 */
export async function checkOpen(row: { transcript: string; projectDir: string }, windowDirs: ReadonlySet<string>): Promise<OpenVerdict> {
  let size: number;
  // Read now, not from the scan: the file may have been deleted or cleaned up since the last scan.
  try { size = (await fs.promises.stat(row.transcript)).size; } catch { return { ok: false, reason: 'missing' }; }
  if (size === 0) { return { ok: false, reason: 'empty' }; }
  return windowDirs.has(row.projectDir) ? { ok: true } : { ok: false, reason: 'otherProject' };
}
