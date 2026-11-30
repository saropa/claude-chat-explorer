/**
 * Which sessions belong to this window's project. The ONE membership rule: the session list's default scope (search.ts), the Activity view,
 * context warnings, auto-titling, the activity-bar badge, the near-full status bar item and the API's live states all use it, so none of them
 * can follow, count, name or write to a session the list would leave out. No vscode import (unit-checked).
 */
import * as fs from 'fs';
import * as path from 'path';
import { projectsRoot } from './files';

/** The transcript folder names (under ~/.claude/projects) of the given workspace folders; a multi-root workspace has one per folder. */
export const projectDirsOf = (folders: readonly string[]): Set<string> => new Set(folders.map((p) => p.replace(/[^a-zA-Z0-9]/g, '-')));

/**
 * Narrows live-session data to the window's project. A session is a member when its transcript sits in one of the project's folders.
 * No folder open, or no transcript yet, means not a member: another project's activity must never show for lack of information.
 */
export class ProjectScope {
  private readonly found = new Map<string, string[]>(); // session id -> transcript folder names; a transcript does not move, so a hit is kept
  private readonly missAt = new Map<string, number>(); // when a lookup last found nothing, so the 250 ms poll does not rescan the disk every time

  /** `folders`: read on every call, so adding or removing a workspace folder applies at once. `root`, `now`, `retryMs`: injectable for the checks. */
  constructor(private readonly folders: () => readonly string[], private readonly root = projectsRoot(), private readonly now: () => number = Date.now, private readonly retryMs = 2000) {}

  /** True when the transcript folder `dir` (an index row's) is one of this window's project folders. No disk access, for whole-index rows. */
  hasDir(dir: string): boolean { return projectDirsOf(this.folders()).has(dir); }

  /** True when session `id` belongs to this window's project. */
  has(id: string): boolean {
    const dirs = projectDirsOf(this.folders());
    // No followed session, or no folder open (the session list is then empty by default too): nothing is a member.
    return !!id && dirs.size > 0 && this.dirsOf(id).some((d) => dirs.has(d));
  }

  /** `id` when it is a member, else '' (the "no followed session" value). */
  one(id: string): string { return this.has(id) ? id : ''; }

  /** Only the member ids, order kept. */
  filter(ids: readonly string[]): string[] { return ids.filter((id) => this.has(id)); }

  /**
   * Hands every consumer its own array of the member ids. Bug fixed: the watcher passes a one-time iterator (Map keys), the first consumer
   * used it up and the next one (auto-titling) always got nothing, so `ids` is read exactly once here.
   */
  fanOut(ids: Iterable<string>, ...consumers: Array<(mine: string[]) => void>): void {
    const mine = this.filter([...ids]);
    for (const take of consumers) { take(mine.slice()); }
  }

  /** Only the member entries of an id-keyed map (the dot map). */
  pick<T>(map: { [id: string]: T }): { [id: string]: T } { return Object.fromEntries(Object.entries(map).filter(([id]) => this.has(id))); }

  /** Transcript folders holding `<id>.jsonl`. Synchronous because the idle caption is built synchronously; each id is scanned once. */
  private dirsOf(id: string): string[] {
    const hit = this.found.get(id);
    if (hit) { return hit; }
    const missed = this.missAt.get(id);
    if (missed !== undefined && this.now() - missed < this.retryMs) { return []; }
    let names: string[] = [];
    try { names = fs.readdirSync(this.root); } catch { /* no projects folder yet: a miss */ }
    const dirs = names.filter((d) => fs.existsSync(path.join(this.root, d, id + '.jsonl')));
    // A brand-new session has no transcript for a moment: only a real find is cached, a miss is retried after retryMs.
    if (dirs.length) { this.found.set(id, dirs); this.missAt.delete(id); } else { this.missAt.set(id, this.now()); }
    return dirs;
  }
}
