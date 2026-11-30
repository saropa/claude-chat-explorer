/** One-time, read-only read of Claude Code's archived chat ids from VS Code's global state database. */
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { msgFill } from './l10nTable';
import { isSessionId } from './sessionId';
import { ERROR_STRINGS } from './stringsErrors';

export type HiddenRead = { ok: true; ids: string[] } | { ok: false; reason: string };
export const KEY = 'Anthropic.claude-code';
export const SQL = `select value from ItemTable where key='${KEY}'`;
const TIMEOUT_MS = 5000;

/** The archived ids in the query output, or the reason there are none (English; the host translates it where shown). */
export function parseHidden(out: string): HiddenRead {
  const text = out.trim();
  // sqlite3 prints nothing when the query matches no row.
  if (!text) { return { ok: false, reason: msgFill(ERROR_STRINGS.dbKeyMissing, KEY) }; }
  let v: any;
  try { v = JSON.parse(text); } catch { return { ok: false, reason: msgFill(ERROR_STRINGS.dbNotJson, KEY) }; }
  const list = v && typeof v === 'object' ? v.hiddenSessionIds : undefined;
  // The layout belongs to another extension, so a changed shape is reported instead of read as "nothing archived".
  if (!Array.isArray(list)) { return { ok: false, reason: msgFill(ERROR_STRINGS.dbNoList, KEY) }; }
  return { ok: true, ids: [...new Set(list.filter(isSessionId))] };
}

/** Copy the database and its -wal and -shm files (when present) into a fresh temp folder; returns the copied database path. */
export function copyOut(db: string, tmp: string): string {
  const to = path.join(tmp, 'state.vscdb');
  fs.copyFileSync(db, to);
  for (const ext of ['-wal', '-shm']) {
    try { fs.copyFileSync(db + ext, to + ext); } catch { /* absent: nothing to copy */ }
  }
  return to;
}

type Run = (file: string, args: string[]) => Promise<string>;
export const runSqlite: Run = (file, args) => new Promise((resolve, reject) => {
  execFile(file, args, { timeout: TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
});

/** Run the sqlite3 command-line tool read-only on a temporary copy; never touches the original, never uses a shell. */
export async function readHidden(db: string, run: Run = runSqlite): Promise<HiddenRead> {
  // Checked first: copying a missing file would surface as a confusing "tool failed" reason.
  if (!fs.existsSync(db)) { return { ok: false, reason: msgFill(ERROR_STRINGS.dbMissing, db) }; }
  let tmp = '';
  try {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ccs-import-'));
    const out = await run('sqlite3', ['-readonly', copyOut(db, tmp), SQL]);
    return parseHidden(out);
  } catch (e) {
    const err = e as NodeJS.ErrnoException & { killed?: boolean };
    // ENOENT is the tool itself missing, and killed is the execFile timeout; both get an actionable sentence.
    if (err.code === 'ENOENT') { return { ok: false, reason: ERROR_STRINGS.sqliteMissing }; }
    if (err.killed) { return { ok: false, reason: msgFill(ERROR_STRINGS.sqliteSlow, TIMEOUT_MS / 1000) }; }
    // Only the first line of the tool's own message fits a notification.
    return { ok: false, reason: msgFill(ERROR_STRINGS.sqliteFailed, String(err.message).split('\n')[0]) };
  } finally {
    if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temp folder cleanup is best effort */ } }
  }
}

/** The global state database of this VS Code build: the folder holding the per-extension storage folders. */
export const stateDbOf = (globalStorage: string): string => path.join(path.dirname(globalStorage), 'state.vscdb');

export interface TabInfo { id: string; title: string; }
export type TabsRead = { ok: true; ids: string[]; hash: string; info?: TabInfo[]; last?: string } | { ok: false; reason: string };

/** Open tabs with their (truncated) titles, plus the last activated session id (the stored value is the id followed by a 13 digit timestamp). */
export function parseTabInfo(out: string): { info: TabInfo[]; last?: string } | undefined {
  try {
    const j = JSON.parse(out.trim());
    if (!Array.isArray(j?.panelTabSessions)) { return undefined; }
    const info: TabInfo[] = [], seen = new Set<string>();
    for (const t of j.panelTabSessions) {
      if (isSessionId(t?.sessionId) && !seen.has(t.sessionId)) { seen.add(t.sessionId); info.push({ id: t.sessionId, title: typeof t.title === 'string' ? t.title : '' }); }
    }
    const raw = typeof j.lastActivationSessionId === 'string' ? j.lastActivationSessionId.slice(0, 36) : '';
    return { info, last: isSessionId(raw) ? raw : undefined };
  } catch { return undefined; }
}

/** The open tab session ids in the query output (titles are truncated, so only ids are used). */
export function parseTabs(out: string): string[] | undefined {
  try {
    const list = JSON.parse(out.trim())?.panelTabSessions;
    if (!Array.isArray(list)) { return undefined; }
    return [...new Set(list.map((t: { sessionId?: unknown }) => t?.sessionId).filter(isSessionId))] as string[];
  } catch { return undefined; }
}

/** workspaceStorage folder of this VS Code build, from the global storage folder of an extension. */
export const workspaceStorageOf = (globalStorage: string): string => path.join(path.dirname(path.dirname(globalStorage)), 'workspaceStorage');

/** Workspace storage hashes whose workspace.json folder is one of the given folder paths, most recently modified state.vscdb first. */
export function hashesFor(root: string, folders: string[]): { all: string[]; match: string[] } {
  const all: { h: string; t: number }[] = [], match: { h: string; t: number }[] = [];
  const want = new Set(folders.map((f) => f.replace(/\/+$/, '')));
  let names: string[] = [];
  try { names = fs.readdirSync(root); } catch { return { all: [], match: [] }; }
  for (const h of names) {
    try {
      const t = fs.statSync(path.join(root, h, 'state.vscdb')).mtimeMs;
      all.push({ h, t });
      const j = JSON.parse(fs.readFileSync(path.join(root, h, 'workspace.json'), 'utf8'));
      const f = typeof j.folder === 'string' ? decodeURIComponent(j.folder.replace(/^file:\/\//, '')).replace(/\/+$/, '') : '';
      if (want.has(f)) { match.push({ h, t }); }
    } catch { /* not a usable workspace folder */ }
  }
  const by = (a: { t: number }, b: { t: number }) => b.t - a.t;
  return { all: all.sort(by).map((x) => x.h), match: match.sort(by).map((x) => x.h) };
}

async function tabsOf(db: string, run: Run): Promise<{ info: TabInfo[]; last?: string } | undefined> {
  let tmp = '';
  try {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ccs-tabs-'));
    return parseTabInfo(await run('sqlite3', ['-readonly', copyOut(db, tmp), SQL]));
  } catch { return undefined; } finally {
    if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* best effort */ } }
  }
}

/** Open tab ids of Claude Code: the newest state.vscdb whose workspace is one of the folders, else the union over every workspace that has the key. Read-only, on temporary copies. */
export async function readTabs(root: string, folders: string[], run: Run = runSqlite): Promise<TabsRead> {
  const { all, match } = hashesFor(root, folders);
  const ids = new Set<string>(), used: string[] = [], info = new Map<string, TabInfo>();
  let last: string | undefined;
  const add = (r: { info: TabInfo[]; last?: string }) => { r.info.forEach((t) => { ids.add(t.id); info.set(t.id, t); }); last ??= r.last; };
  for (const h of match.slice(0, 1)) {
    const r = await tabsOf(path.join(root, h, 'state.vscdb'), run);
    if (r) { add(r); used.push(h); }
  }
  if (used.length) { return { ok: true, ids: [...ids], hash: used[0], info: [...info.values()], last }; }
  for (const h of all) {
    const r = await tabsOf(path.join(root, h, 'state.vscdb'), run);
    if (r) { add(r); used.push(h); }
  }
  if (!used.length) { return { ok: false, reason: 'no workspace database has the agent tab list' }; }
  return { ok: true, ids: [...ids], hash: used.join(',') + ' (all)', info: [...info.values()] };
}
