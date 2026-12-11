/** Repository layer of the Open Work scan: worktrees, default branch, merged branches, and the text of the remove command. Read-only. */
import * as fs from 'fs';
import * as path from 'path';
import { createdOf } from './workCreated';
import { aheadBehindAll, commitMergedOf, Ctx, defaultBranchOf, divergeOf, git, mergedOf, statusOf, whyFailed } from './wipGit';
import { BRANCH_FORMAT, BranchInfo, parseBranchInfo, parseLocalBranches, parseWorktrees, REF_FORMAT, StatusParts } from './wipParse';
import { WorktreeInfo } from './wipTypes';

export const MAX_WT_STATUS = 20;
export const MAX_LOCALS = 3000;
export const MAX_CREATED = 400; // branches (newest first) whose reflog file is read for the creation time
export const MAX_DIVERGE = 80; // branches whose distance from the default branch is read (worktree branches first, then the newest)
export const REPO_GIT_SLOTS = 2; // the page lane has 3 git slots: 2 for folders, the repository layer keeps to its own share so it cannot starve them or itself

/** Git facts of one worktree as the page needs them. */
export interface WtFacts { ok: boolean; reason?: string; fileTotal: number; ahead: number; behind: number; gone: boolean; upstream?: string; files: Array<{ s: string; p: string }>; }

export interface WtOut extends WorktreeInfo {
  real: string; // path with links resolved, for matching a chat folder
  merged: boolean | null; // merged into the default branch; null when that cannot be told
  facts?: WtFacts;
}

/** A local branch of the project status: upstream facts, last commit date and author, and its distance from the default branch (undefined when not read). */
export interface BranchRow extends BranchInfo { ahead?: number; behind?: number; cr?: number; } // cr: creation time, unix seconds (reflog), when known

/** A remote-only branch that is not merged: its name (without the remote), tip date (unix seconds) and author. */
export interface RemoteBranch { n: string; ts: number; au: string; }
/** A folder that looks like a worktree of this repository but is not registered; git says whether it has a .git entry. */
export interface Stray { name: string; path: string; git: boolean; }
export const MAX_REMOTES = 100;
export const MAX_STRAY = 20;

/** What the repository layer found. */
export interface RepoOut {
  common: string; name: string; main: string; def?: string; defLocal?: string; merged: string[]; worktrees: WtOut[]; reason?: string;
  locals?: string[]; // names of the local branches (capped), so the pull request layer can match branches that have no worktree
  info?: BranchRow[]; // every local branch (capped at MAX_LOCALS), newest commit first, for the project status
  remotes?: RemoteBranch[]; // remote branches (origin) with no local branch of that name that are not merged into the default branch: "remote only" rows
  stray?: Stray[]; // folders named <repo>-wt-* next to the main checkout (or one level up) that git does not list as worktrees
  ghUrl?: string; // https://github.com/<owner>/<repo> from the origin remote; stays on the host (the page only learns that a link exists)
}

const real = async (p: string): Promise<string> => { try { return await fs.promises.realpath(p); } catch { return p; } };
const isDir = async (p: string): Promise<boolean> => { try { return (await fs.promises.stat(p)).isDirectory(); } catch { return false; } };

export const factsOf = (s: StatusParts | string): WtFacts =>
  typeof s === 'string' ? { ok: false, reason: s, fileTotal: 0, ahead: 0, behind: 0, gone: false, files: [] }
    : { ok: true, fileTotal: s.fileTotal, ahead: s.ahead, behind: s.behind, gone: s.gone, upstream: s.upstream, files: s.files };

/** Repository name from the common git dir (`.../proj/.git` is proj, `.../proj.git` is proj). */
export function repoName(common: string, main: string): string {
  const b = path.basename(common) === '.git' ? path.basename(path.dirname(common)) : path.basename(common).replace(/\.git$/, '');
  return b || path.basename(main);
}

/** Worktrees, default branch and merged state of one repository. onPartial is called once the list is known (before the per-worktree status runs) so the page can show rows early. */
export async function readRepo(c: Ctx, common: string, top: string, onPartial?: (r: RepoOut) => void): Promise<RepoOut | string> {
  const wt = await git(c, top, ['worktree', 'list', '--porcelain', '-z']);
  if (wt.code !== 0) { return whyFailed(wt); }
  const list = parseWorktrees(wt.stdout);
  const worktrees: WtOut[] = [];
  for (const w of list) { worktrees.push({ ...w, real: await real(w.path), missing: !(await isDir(w.path)), merged: null }); }
  const main = worktrees[0]?.path ?? path.dirname(common);
  const out: RepoOut = { common, name: repoName(common, main), main, merged: [], worktrees };
  onPartial?.(out); // rows show at once, even if a later step times out
  const def = await defaultBranchOf(c, top);
  if (def) {
    out.def = def;
    out.defLocal = def.replace(/^origin\//, '');
    const m = await mergedOf(c, top, def);
    if (typeof m !== 'string') { out.merged = m; }
    await markMerged(c, top, out, typeof m !== 'string');
  }
  onPartial?.(out);
  const [lb, ro] = await Promise.all([git(c, top, ['for-each-ref', '--format=' + BRANCH_FORMAT, 'refs/heads']), git(c, top, ['remote', 'get-url', 'origin'])]);
  if (lb.code === 0) {
    out.locals = parseLocalBranches(lb.stdout).map((b) => b.name).filter((n) => !n.startsWith('-')).slice(0, MAX_LOCALS);
    out.info = parseBranchInfo(lb.stdout).filter((b) => !b.name.startsWith('-')).sort((x, y) => y.ts - x.ts || x.name.localeCompare(y.name)).slice(0, MAX_LOCALS);
  }
  out.remotes = await remotesOf(c, top, out);
  out.stray = await strayOf(out);
  const gh = ro.code === 0 ? githubRepoOf(ro.stdout) : undefined;
  if (gh) { out.ghUrl = 'https://github.com/' + gh.owner + '/' + gh.repo; }
  onPartial?.(out);
  await created(c, common, out);
  await diverge(c, top, out);
  const linked = worktrees.filter((w) => !w.missing).slice(0, MAX_WT_STATUS); // the main checkout too: the project status lists every worktree with its changed-file count
  await capped(c, linked, async (w) => { const f = factsOf(await statusOf(c, w.path)); if (!c.signal?.aborted) { w.facts = f; } }); // after a timeout the finished worktrees keep their facts; the rest stay unread
  return out;
}

/** Fill the creation time of each branch from its reflog file (plain file reads, capped at MAX_LOCALS branches). */
async function created(c: Ctx, common: string, r: RepoOut): Promise<void> {
  if (!r.info) { return; }
  const at = await createdOf(common, r.info.slice(0, MAX_CREATED).map((b) => b.name), c.signal);
  for (const b of r.info) { const t = at.get(b.name); if (t) { b.cr = t; } }
}

/** Fill ahead and behind (against the default branch) on the branches: one for-each-ref call, or, when git cannot do that, one rev-list per branch (worktree branches first, then the newest, up to MAX_DIVERGE). */
async function diverge(c: Ctx, top: string, r: RepoOut): Promise<void> {
  if (!r.def || !r.info) { return; }
  const all = await aheadBehindAll(c, top, r.def);
  if (c.signal?.aborted) { return; }
  if (typeof all !== 'string') { for (const b of r.info) { const d = all.get(b.name); if (d) { b.ahead = d.ahead; b.behind = d.behind; } } return; }
  const wt = new Set(r.worktrees.map((w) => w.branch));
  const todo = [...r.info.filter((b) => wt.has(b.name)), ...r.info.filter((b) => !wt.has(b.name))].filter((b) => b.name !== r.defLocal).slice(0, MAX_DIVERGE);
  await capped(c, todo, async (b) => { const d = await divergeOf(c, top, r.def!, 'refs/heads/' + b.name); if (d && !c.signal?.aborted) { b.ahead = d.ahead; b.behind = d.behind; } });
}

/** Run fn over the items with at most REPO_GIT_SLOTS in flight; nothing new starts once the lane is aborted. */
async function capped<T>(c: Ctx, items: T[], fn: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  const worker = async (): Promise<void> => {
    for (; !c.signal?.aborted && i < items.length;) { await fn(items[i++]); }
  };
  await Promise.all(Array.from({ length: Math.min(REPO_GIT_SLOTS, items.length) }, worker));
}

/** Fill merged on each linked worktree: by branch name, or for a detached one by its commit. */
async function markMerged(c: Ctx, top: string, r: RepoOut, haveList: boolean): Promise<void> {
  const set = new Set(r.merged);
  await capped(c, r.worktrees.filter((w) => !w.main), async (w) => {
    if (w.detached) { const v = await commitMergedOf(c, top, r.def!, w.head); w.merged = v === undefined ? null : v; }
    else if (haveList && w.branch) { w.merged = w.branch !== r.defLocal && set.has(w.branch); }
  });
}

/** Characters a Windows shell would still act on inside quotes ($ ` % " ! ^ & | < > ( ), smart quotes, control characters): no command is built for them. */
const WIN_UNSAFE = /[$`%"!^&|<>()\u0000-\u001f\u007f\u2018\u2019\u201a\u201b\u201c\u201d]/;
export const winUnsafe = (s: string): boolean => WIN_UNSAFE.test(s);

/** Quote one argument for the user's shell: single quotes on macOS and Linux and in PowerShell (a quote inside is doubled there, escaped as '\'' on POSIX). Callers never pass a Windows argument that winUnsafe accepts. */
export function quoteArg(s: string, win: boolean = process.platform === 'win32'): string {
  return win ? "'" + s.replace(/'/g, "''") + "'" : "'" + s.replace(/'/g, "'\\''") + "'";
}

/** The command to paste in a terminal for a leftover worktree; '' when it is the main checkout or locked; 'manual' when Windows would misread a character in the path or branch. It never contains --force or -D. */
export function removeCommand(r: { main: string; defLocal?: string }, w: { path: string; branch: string; main: boolean; locked: boolean; missing: boolean; merged: boolean | null }, win: boolean = process.platform === 'win32'): string {
  if (w.main || w.locked) { return ''; }
  const dropBranch = !(w.merged === true && w.branch && w.branch !== r.defLocal && !w.branch.startsWith('-'));
  if (win && (winUnsafe(r.main) || (!w.missing && (winUnsafe(w.path) || (!dropBranch && winUnsafe(w.branch)))))) { return 'manual'; }
  const g = 'git -C ' + quoteArg(r.main, win);
  if (w.missing) { return g + ' worktree prune'; }
  const lines = [g + ' worktree remove ' + quoteArg(w.path, win)];
  if (!dropBranch) { lines.push(g + ' branch -d ' + quoteArg(w.branch, win)); }
  return lines.join('\n');
}

export const MAX_BRANCH_ROWS = 50;
/** A local branch nothing uses: no worktree, no chat, not the default branch. merged and gone say whether it is safe to delete; neither means it has unmerged work. */
export interface BranchOut { name: string; merged: boolean; gone: boolean; }

/** Leftover local branches of one repository (one read-only for-each-ref call). inUse holds the branches of chats in scope. A failed call returns its reason. */
export async function branchesOf(c: Ctx, r: RepoOut, inUse: Set<string>): Promise<{ list: BranchOut[]; more: number } | string> {
  const top = r.worktrees.find((w) => !w.missing)?.path;
  if (!top) { return 'folder missing'; }
  const res = await git(c, top, ['for-each-ref', '--format=' + REF_FORMAT, 'refs/heads']);
  if (res.code !== 0) { return whyFailed(res); }
  const used = new Set([...inUse, ...r.worktrees.map((w) => w.branch)]);
  if (r.defLocal) { used.add(r.defLocal); }
  const merged = new Set(r.merged);
  const all = parseLocalBranches(res.stdout)
    .filter((b) => !b.name.startsWith('-') && !used.has(b.name))
    .map((b) => ({ name: b.name, merged: merged.has(b.name), gone: b.gone }));
  return { list: all.slice(0, MAX_BRANCH_ROWS), more: Math.max(0, all.length - MAX_BRANCH_ROWS) };
}

/** The command to paste in a terminal that deletes one leftover branch ('git branch -d', which git itself refuses for an unmerged branch); '' for the default branch or an option-like name; 'manual' when Windows would misread a character. Never --force or -D. */
export function branchCommand(r: { main: string; defLocal?: string }, branch: string, win: boolean = process.platform === 'win32'): string {
  if (!branch || branch.startsWith('-') || branch === r.defLocal) { return ''; }
  if (win && (winUnsafe(r.main) || winUnsafe(branch))) { return 'manual'; }
  return 'git -C ' + quoteArg(r.main, win) + ' branch -d ' + quoteArg(branch, win);
}

const GH_NAME = /^[A-Za-z0-9_.-]+$/;
/** Owner and repository of a github.com remote address (https, ssh:// or scp style); undefined for any other host, so no link is built for it. */
export function githubRepoOf(remote: string): { owner: string; repo: string } | undefined {
  const t = String(remote || '').trim();
  const m = /^(?:https?|ssh|git):\/\/(?:[^@/\s]+@)?github\.com(?::\d+)?\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(t) ?? /^(?:[^@\s/:]+@)?github\.com:([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(t);
  if (!m || !GH_NAME.test(m[1]) || !GH_NAME.test(m[2]) || /^\.+$/.test(m[1]) || /^\.+$/.test(m[2])) { return undefined; }
  return { owner: m[1], repo: m[2] };
}

/** The github.com page of a branch (https only, host github.com, every path segment encoded); undefined when the remote is not on github.com or the branch name is unusual. */
export function githubBranchUrl(remote: string, branch: string): string | undefined {
  const r = githubRepoOf(remote);
  if (!r || typeof branch !== 'string' || !branch || branch.length > 250 || /[\u0000-\u001f\u007f]/.test(branch)) { return undefined; }
  const segs = branch.split('/');
  if (segs.some((x) => !x || x === '.' || x === '..')) { return undefined; }
  return 'https://github.com/' + r.owner + '/' + r.repo + '/tree/' + segs.map(encodeURIComponent).join('/');
}

/** Remote branches of origin that have no local branch and are not merged into the default branch (two read-only for-each-ref calls); empty on any failure. */
export async function remotesOf(c: Ctx, top: string, r: RepoOut): Promise<RemoteBranch[]> {
  const list = await git(c, top, ['for-each-ref', '--format=%(refname:lstrip=3)%09%(committerdate:unix)%09%(authorname)', 'refs/remotes/origin']);
  if (list.code !== 0) { return []; }
  const local = new Set([...(r.locals ?? []), ...r.worktrees.map((w) => w.branch)]);
  let merged = new Set<string>();
  // The default branch name goes into a git argument, so it is used only when it holds plain ref characters.
  if (r.def && /^[A-Za-z0-9_./-]+$/.test(r.def)) {
    const m = await git(c, top, ['for-each-ref', '--merged=' + r.def, '--format=%(refname:lstrip=3)', 'refs/remotes/origin']);
    if (m.code === 0) { merged = new Set(m.stdout.split(/\r?\n/).filter(Boolean)); }
  }
  const out: RemoteBranch[] = [];
  for (const line of list.stdout.split(/\r?\n/)) {
    const [n, ts = '', ...au] = line.split('\t');
    if (!n || n === 'HEAD' || n.startsWith('-') || local.has(n) || merged.has(n) || n === r.defLocal) { continue; }
    out.push({ n, ts: Number(ts) > 0 ? Number(ts) : 0, au: au.join('\t').slice(0, 60) });
  }
  return out.sort((a, b) => b.ts - a.ts || a.n.localeCompare(b.n)).slice(0, MAX_REMOTES);
}

/** Folders named <repo>-wt-* in the folder that holds the main checkout and the one above it, that git does not list as worktrees (plain directory reads). */
export async function strayOf(r: RepoOut): Promise<Stray[]> {
  const known = new Set<string>();
  for (const w of r.worktrees) { known.add(path.resolve(w.path)); known.add(path.resolve(w.real)); }
  const prefix = r.name + '-wt-';
  const parent = path.dirname(r.main), dirs = [...new Set([parent, path.dirname(parent)])];
  const out: Stray[] = [];
  for (const d of dirs) {
    let names: string[] = [];
    try { names = await fs.promises.readdir(d); } catch { continue; }
    for (const n of names.sort()) {
      if (!n.startsWith(prefix) || n.length <= prefix.length) { continue; }
      const p = path.join(d, n);
      if (known.has(p) || known.has(await real(p)) || !(await isDir(p))) { continue; }
      let g = false;
      try { await fs.promises.stat(path.join(p, '.git')); g = true; } catch { g = false; }
      out.push({ name: n, path: p, git: g });
      if (out.length >= MAX_STRAY) { return out; }
    }
  }
  return out;
}
