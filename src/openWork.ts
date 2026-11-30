/** Host side of the Open Work page: one editor tab, its messages, the chat list it shows and the streamed git scan. Never imports ./client: it gets a soft request. */
import * as path from 'path';
import * as vscode from 'vscode';
import { hostTr } from './l10nHost';
import { Hub } from './hub';
import { openWorkHtml, OW_TITLE } from './openWorkHtml';
import { DotMap } from './liveState';
import { isSessionId } from './sessionId';
import { capDone } from './workModel';
import { knownMessage } from './pageStrings';
import { cleanView, prefsHidden, savedView, STATE_VER, View } from './workState';
import { MAX_FOLDERS, WorkScan } from './workScan';
import { dotsAnimated } from './dotAnim';
import { projectsRoot } from './files';
import { buildCleanup, CleanRow, MAX_ROWS, resumeCommand } from './workCleanHost';

export const OPEN_WORK_CMD = 'saropaChats.openWork';
const PANEL_TYPE = 'saropaChats.openWork';
const PREFS_KEY = 'saropaChats.openWorkPrefs';
const DONE_KEY = 'saropaChats.openWorkDone';
const VIEW_KEY = 'saropaChats.openWorkView'; // filter text, state filters and sort: kept per workspace
const SUMMARY_MAX_CHARS = 100000;
const BANDS = ['needs', 'finish', 'waiting', 'tidy', 'idle'];
const REFRESH_DEBOUNCE_MS = 1000;
const FIND_MAX_CHARS = 80; // the title length the Find action sends
const DONE_MAX = 500;
const FP_MAX = 200;
const REVISIT_MS = 60000;
const STOPPED_RESCAN_MS = 10000;

export interface OpenWorkRowOut { id: string; title: string; last?: number; cwd?: string; fk?: string; [k: string]: unknown; }
export interface OpenWorkDeps {
  softRequest: (m: object) => Promise<any>; // client.request(m, true, true): a stall rejects, never restarts the worker
  pins: () => string[];
  archived: () => string[];
  dots: () => DotMap;
  resume: (id: string) => Promise<void>;
  copyNote: (id: string, state: (id: string, s: 'busy' | 'done' | '') => void) => Promise<void>;
  setArchived: (id: string, on: boolean) => Promise<void>;
  setPinned: (id: string, on: boolean) => Promise<void>;
  find: (query: string) => Promise<void>;
  poke: () => void; // read the live state again
  log: (where: string, e: unknown) => void;
  scan: WorkScan;
  workspace: () => string[];
  prsOn: () => boolean; // the setting lookupPullRequests; off means no gh call and no pull request state
}
interface Prefs { hidden: string[]; }
interface Model { gh?: object; chats?: object; notes?: object; progress?: object; end?: object; folder: Map<string, object>; repo: Map<string, object>; prs: Map<string, object>; checks: Map<string, object>; rel: Map<string, object>; }
const newModel = (): Model => ({ folder: new Map(), repo: new Map(), prs: new Map(), checks: new Map(), rel: new Map() });
const REL_DEBOUNCE_MS = 300;

/** Days of history shown, from the setting (1 to 90, default 14). */
export function openWorkDays(): number {
  const n = Number(vscode.workspace.getConfiguration('saropaChats').get('openWorkDays'));
  return Number.isFinite(n) ? Math.min(90, Math.max(1, Math.floor(n))) : 14;
}

export class OpenWork {
  private panel?: vscode.WebviewPanel;
  private scanNo = 0;
  private reqNo = 0;
  private cap = MAX_FOLDERS;
  private scanned = new Set<string>();
  private scanning = false;
  private lastEnd = 0;
  private model: Model = newModel();
  private chatFk = new Map<string, string>();
  private rowIds: string[] = [];
  private readonly relKeys = new Set<string>(); // workspace repository keys whose layer ended
  private relTimer?: NodeJS.Timeout;
  private prevRunning = new Set<string>();
  private titles = new Map<string, string>();
  private timer?: NodeJS.Timeout;
  private readonly rescan = new Set<NodeJS.Timeout>();

  constructor(private readonly ctx: vscode.ExtensionContext, private readonly hub: Hub, private readonly d: OpenWorkDeps) {}

  private get prefs(): Prefs {
    const p = this.ctx.globalState.get<Partial<Prefs>>(PREFS_KEY) ?? {};
    return { hidden: prefsHidden(p, BANDS) };
  }

  /** The page's filter box, state filters and sort order for this workspace; anything unexpected falls back to the default. */
  private get view(): View { return savedView(this.ctx.workspaceState.get<unknown>(VIEW_KEY)); }

  /** Marked-done chats as [id, fingerprint], oldest first. */
  private get done(): Array<[string, string]> {
    const v = this.ctx.globalState.get<unknown>(DONE_KEY);
    return Array.isArray(v) ? (v as unknown[]).filter((x): x is [string, string] => Array.isArray(x) && typeof x[0] === 'string' && typeof x[1] === 'string') : [];
  }

  /** Open the tab, or bring the open one forward. */
  show(): void {
    if (this.panel) { this.panel.reveal(); return; }
    const panel = vscode.window.createWebviewPanel(PANEL_TYPE, hostTr(OW_TITLE), vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [] });
    this.panel = panel;
    panel.webview.html = openWorkHtml(String(this.ctx.extension?.packageJSON?.version ?? ''), hostTr); // hostTr: page text in the display language
    const subs = [
      panel.webview.onDidReceiveMessage((m) => { void this.onMessage(m); }),
      panel.onDidChangeViewState(() => { if (panel.visible) { this.d.poke(); if (!this.scanning && Date.now() - this.lastEnd > REVISIT_MS) { void this.refresh({ restart: true }); } } }),
      this.hub.on('dots', () => this.onDots()),
      this.hub.on('indexed', () => this.later()),
      this.hub.on('changed', () => this.later()),
      this.hub.on('archived', () => { void this.refresh(); }),
      vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration('saropaChats.lookupPullRequests')) { void this.refresh({ restart: true }); } }),
    ];
    panel.onDidDispose(() => { subs.forEach((s) => s.dispose()); this.close(); });
    // The page posts 'ready' once its listener is attached; the full model is replayed then.
  }

  /** Panel closed: queued git work is dropped and running git commands are killed. */
  private close(): void {
    this.d.scan.cancel();
    clearTimeout(this.timer);
    this.timer = undefined;
    this.rescan.forEach((t) => clearTimeout(t));
    this.rescan.clear();
    this.panel = undefined;
    this.scanning = false;
    this.scanned = new Set();
    this.model = newModel();
    clearTimeout(this.relTimer);
    this.relTimer = undefined;
    this.relKeys.clear();
    this.reqNo++;
  }

  private post(m: object): void {
    try { this.panel?.webview.postMessage(m).then(undefined, (e) => this.d.log('open work post', e)); } catch (e) { this.d.log('open work post', e); }
  }

  /** A message of the current scan: kept for replay, then posted. */
  private postScan(m: any): void {
    const k = this.model;
    if (m.type === 'folder' || m.type === 'repo') { (m.type === 'folder' ? k.folder : k.repo).set(String(m.key), m); }
    else if (m.type === 'rel') { k.rel.set(String(m.rk), m); }
    else if (m.type === 'prs') { k.prs.set(String(m.repo), m); }
    else if (m.type === 'gh') { k.gh = m; }
    else if (m.type === 'checks') { k.checks.set(m.repo + '|' + m.n, m); }
    else if (m.type === 'progress') { k.progress = m; }
    else if (m.type === 'end') { k.end = m; }
    this.post(m);
    if (m.type === 'repo' && m.state === 'ok' && m.ws === true) { this.relKeys.add(String(m.key)); this.relSoon(); }
  }

  /** The chats that relate to each worktree and branch: asked once the repository layer ended, and again when the chat list changes. One request at a time, 300 ms after the last trigger. */
  private relSoon(): void {
    clearTimeout(this.relTimer);
    this.relTimer = setTimeout(() => { this.relTimer = undefined; this.relKeys.forEach((rk) => { void this.relRun(rk, this.scanNo); }); }, REL_DEBOUNCE_MS);
  }

  private async relRun(rk: string, scan: number): Promise<void> {
    const base = this.d.scan.relInput(rk);
    if (!base || !this.panel) { return; }
    let msg: { [k: string]: unknown } = { type: 'rel', scan, rk, ok: false };
    try {
      const r = await this.d.softRequest({ t: 'openWorkRel', ids: this.rowIds, ...base });
      if (r?.ok === true) { msg = { type: 'rel', scan, rk, ok: true, w: r.w ?? {}, b: r.b ?? {} }; }
      else if (r?.indexing === true) { msg = { type: 'rel', scan, rk, ok: false, indexing: true }; }
    } catch (e) { this.d.log('open work chat match', e); }
    if (scan === this.scanNo && this.panel) { this.postScan(msg); }
  }

  /** Index events come in bursts: one refresh a second at most. */
  private later(): void {
    if (this.timer) { return; }
    this.timer = setTimeout(() => { this.timer = undefined; void this.refresh(); }, REFRESH_DEBOUNCE_MS);
  }

  /** A chat that stopped running changed its folder: read that folder again 10 s later. */
  private onDots(): void {
    const dots = this.d.dots();
    this.post({ type: 'dots', map: dots, anim: dotsAnimated() });
    const now = new Set(Object.keys(dots).filter((id) => dots[id]?.s === 'running'));
    for (const id of this.prevRunning) {
      const fk = now.has(id) ? undefined : this.chatFk.get(id);
      if (!fk) { continue; }
      const t = setTimeout(() => { this.rescan.delete(t); this.d.scan.retry(fk, true); }, STOPPED_RESCAN_MS);
      this.rescan.add(t);
    }
    this.prevRunning = now;
  }

  /**
   * Ask the worker (soft) for the chats in scope and post them; a failure posts a message the page shows with Retry.
   * A git scan starts when the folders changed or when asked (restart, force); force skips the folder caches.
   */
  async refresh(o: { force?: boolean; restart?: boolean } = {}): Promise<void> {
    const req = ++this.reqNo;
    try {
      const dots = this.d.dots();
      const r = await this.d.softRequest({ t: 'openWork', days: openWorkDays(), pins: this.d.pins(), archived: this.d.archived(), live: Object.keys(dots), folders: this.d.workspace() });
      if (req !== this.reqNo) { return; } // a newer refresh owns the page
      const raw: OpenWorkRowOut[] = Array.isArray(r?.rows) ? r.rows : [];
      const all = [...new Set([...this.d.workspace(), ...raw.map((x) => String(x.cwd ?? '')).filter(Boolean)])]; // the workspace folder is scanned even when no chat ran in them, so their worktrees and branches are listed
      const wanted = all.slice(0, this.cap);
      const same = !o.force && !o.restart && this.scanned.size > 0 && wanted.every((c) => this.scanned.has(c));
      const rows = this.rowsOut(raw);
      this.titles = new Map(rows.map((x) => [x.id, String(x.title ?? '')]));
      this.rowIds = rows.map((x) => x.id);
      if (!same) { this.scanNo++; this.model = newModel(); }
      const msg = { type: 'chats', scan: this.scanNo, rows, indexing: r?.indexing === true, scanning: !same };
      this.model.chats = msg;
      this.post(msg);
      if (!same) { this.begin(raw, wanted, all.length - wanted.length, o.force === true); } else { this.relSoon(); }
    } catch (e) {
      this.d.log('open work chats', e);
      // The page shows its own translated sentence for a failed list; this English text only marks the failure.
      if (req === this.reqNo) { this.post({ type: 'chatsFailed', scan: this.scanNo, message: 'Could not load sessions' }); }
    }
  }

  /** Page rows: the working folder becomes an opaque key (the path stays here). */
  private rowsOut(raw: OpenWorkRowOut[]): OpenWorkRowOut[] {
    this.chatFk = new Map();
    return raw.map((x) => {
      const { cwd, ...rest } = x;
      const fk = cwd ? this.d.scan.keyOf(String(cwd)) : undefined;
      if (fk) { this.chatFk.set(x.id, fk); }
      return fk ? { ...rest, fk } : rest;
    });
  }

  private begin(raw: OpenWorkRowOut[], wanted: string[], more: number, force: boolean): void {
    this.scanned = new Set(wanted);
    const last = new Map<string, number>();
    for (const x of raw) { const c = String(x.cwd ?? ''); if (c && !last.has(c)) { last.set(c, Number(x.last) || 0); } }
    const notes = { type: 'notes', scan: this.scanNo, more, prsOn: this.d.prsOn() };
    this.model.notes = notes;
    this.post(notes);
    this.scanning = true;
    void this.d.scan.start(this.scanNo, wanted.map((cwd) => ({ cwd, last: last.get(cwd) ?? 0 })), force, (m) => this.postScan(m)).then(() => { this.scanning = false; this.lastEnd = Date.now(); });
  }

  private replay(): void {
    const p = this.prefs;
    this.post({ type: 'init', v: 4, prsOn: this.d.prsOn(), days: openWorkDays(), hidden: p.hidden, ws: this.d.workspace().length, done: Object.fromEntries(this.done), view: this.view, win: process.platform === 'win32' });
    this.post({ type: 'dots', map: this.d.dots(), anim: dotsAnimated() });
    const k = this.model;
    if (!k.chats) { void this.refresh(); return; }
    [k.chats, k.notes, k.gh, ...k.folder.values(), ...k.repo.values(), ...k.rel.values(), ...k.prs.values(), ...k.checks.values(), k.progress, k.end].forEach((m) => { if (m) { this.post(m); } });
  }

  private async onMessage(m: any): Promise<void> {
    try {
      if (!m || typeof m !== 'object') { return; }
      const t = m.type;
      if (t === 'ready') { this.replay(); }
      else if (t === 'refresh') { this.d.poke(); await this.refresh({ force: m.force !== false }); }
      else if (t === 'retry') { if (typeof m.key === 'string' && /^[frp]\d{1,6}$/.test(m.key)) { this.d.scan.retry(m.key); } }
      else if (t === 'openPr' || t === 'copyPr') { await this.prLink(t === 'copyPr', String(m.repo), Number(m.n)); }
      else if (t === 'openBranch') { await this.branchLink(String(m.repo), String(m.branch), Number(m.n)); }
      else if (t === 'openRepo') { await this.repoLink(String(m.repo)); }
      else if (t === 'prsSetting') { await vscode.commands.executeCommand('workbench.action.openSettings', 'saropaChats.lookupPullRequests'); }
      else if (t === 'scanMore') { this.cap += MAX_FOLDERS; await this.refresh({ restart: true }); }
      else if (t === 'prefs') { void this.savePrefs(m); }
      else if (t === 'openFile') { await this.openFile(String(m.key), Number(m.i)); }
      else if (t === 'copyRemove') { await this.copyRemove(String(m.key)); }
      else if (t === 'view') { await this.ctx.workspaceState.update(VIEW_KEY, { ...cleanView(m), v: STATE_VER }); }
      else if (t === 'summary') { await this.copySummary(m.text, m.n); }
      else if (t === 'branches') { await this.branches(String(m.key)); }
      else if (t === 'copyBranch') { await this.copyBranch(String(m.key), Number(m.i)); }
      else if (t === 'expand') { await this.expand(String(m.id)); }
      else if (t === 'cleanup') { await this.cleanup(m); }
      else { await this.onChat(m); }
    } catch (e) { this.d.log('open work message ' + String(m?.type), e); }
  }

  private async savePrefs(m: any): Promise<void> {
    await this.ctx.globalState.update(PREFS_KEY, { v: STATE_VER, hidden: Array.isArray(m.hidden) ? m.hidden.filter((b: unknown) => BANDS.includes(String(b))) : [] });
  }

  /** "Ask <chat> to clean up": build the prompt with receipts for the rows this chat created (the page names a repository key, the chat id and branch or worktree keys; each is checked against the
   *  scan, and a row the chat did not create is dropped). Copy puts the prompt on the clipboard. Resume opens the chat; the agent panel cannot be pre-filled, so the prompt is copied and the terminal
   *  command is offered. Nothing is run. */
  private async cleanup(m: any): Promise<void> {
    const rk = String(m.rk), id = m.id;
    if (!/^r\d{1,6}$/.test(rk) || !isSessionId(id)) { return; }
    const rows: CleanRow[] | undefined = m.all === true ? undefined : (Array.isArray(m.rows) ? m.rows.slice(0, MAX_ROWS) : [])
      .map((x: any): CleanRow => ({ b: typeof x?.b === 'string' && x.b.length <= 250 ? x.b : undefined, w: typeof x?.w === 'string' && /^[ws]?\d{1,6}$/.test(x.w) ? x.w : undefined }));
    const k = this.model;
    const out = await buildCleanup(this.d.scan, { rel: k.rel.get(rk) as any, prs: k.prs.get(rk), checks: k.checks }, rk, id, this.titles.get(id) ?? 'this session', projectsRoot(), rows);
    if (!out) { void vscode.window.showInformationMessage(vscode.l10n.t('Nothing to ask about: this session is not the certain creator of that row. Refresh and try again.')); return; }
    await vscode.env.clipboard.writeText(out.text);
    // One item and several items are separate whole sentences, so a language can inflect each.
    const one = out.n === 1, size = out.text.length;
    if (m.mode !== 'resume') {
      void vscode.window.showInformationMessage(one ? vscode.l10n.t('Copied the clean-up prompt for one item ({0} characters). Paste it into the session.', size)
        : vscode.l10n.t('Copied the clean-up prompt for {0} items ({1} characters). Paste it into the session.', out.n, size));
      return;
    }
    await this.d.resume(id);
    const opened = one ? vscode.l10n.t('Opened the session. It cannot be pre-filled, so the clean-up prompt for one item is on your clipboard: paste it into the session.')
      : vscode.l10n.t('Opened the session. It cannot be pre-filled, so the clean-up prompt for {0} items is on your clipboard: paste it into the session.', out.n);
    const pick = await vscode.window.showInformationMessage(opened, vscode.l10n.t('Copy terminal command')); // the only button, so any pick means it
    if (pick) { await vscode.env.clipboard.writeText(resumeCommand(out.dir, id, process.platform === 'win32')); void vscode.window.showInformationMessage(vscode.l10n.t('Copied the terminal command. Paste the prompt after it starts (it is no longer on the clipboard).')); }
  }

  /** Messages that act on one chat; the id is validated before any use. */
  private async onChat(m: any): Promise<void> {
    const id = m.id;
    if (!isSessionId(id)) { this.d.log('open work', new Error(`Ignored ${String(m.type)} with invalid id`)); return; }
    if (m.type === 'open') { await this.d.resume(id); }
    else if (m.type === 'handover') { await this.d.copyNote(id, (cid, state) => this.post({ type: 'handoverState', id: cid, state })); }
    else if (m.type === 'find') { await this.find(id); }
    else if (m.type === 'archive') { await this.archive(id, m.on !== false); }
    else if (m.type === 'pin') { await this.d.setPinned(id, m.on !== false); }
    else if (m.type === 'done') { await this.markDone(id, m.on !== false, m.fp); }
  }

  /** Mark done keeps the chat's fingerprint (at most 500, oldest dropped); the page hides the row while it still matches. */
  private async markDone(id: string, on: boolean, fp: unknown): Promise<void> {
    const rest = this.done.filter(([k]) => k !== id);
    if (on && typeof fp === 'string' && fp.length <= FP_MAX) { rest.push([id, fp]); }
    await this.ctx.globalState.update(DONE_KEY, capDone(rest, new Set(this.titles.keys()), DONE_MAX)); // at the cap: marks of chats no longer listed go first
  }

  /** The unpushed commits of a row (a chat id or a worktree key) for its expanded view. */
  private async expand(id: string): Promise<void> {
    const key = isSessionId(id) ? this.chatFk.get(id) : /^[fw]\d{1,6}$/.test(id) ? id : undefined;
    if (!key) { this.post({ type: 'detail', id, commits: null, reason: 'Git state is not loaded for this row' }); return; } // always answer: the page shows Retry
    const r = await this.d.scan.commits(key); // reasons stay English here; the page translates them (msgKnown)
    this.post({ type: 'detail', id, commits: r.commits ?? null, reason: r.reason ?? '' });
  }

  /** Open a changed file from a row (resolved from the last scan result, never from a path the page sent). */
  private async openFile(key: string, i: number): Promise<void> {
    if (!/^[fw]\d{1,6}$/.test(key)) { return; }
    const t = this.d.scan.fileOf(key, i);
    if (!t) { return; }
    const p = path.resolve(t.top, t.file.p);
    if (!p.startsWith(t.top + path.sep)) { return; }
    try { await vscode.window.showTextDocument(vscode.Uri.file(p)); } catch { void vscode.window.showInformationMessage(vscode.l10n.t('That file is not available (it may be deleted).')); }
  }

  /** Open or copy a pull request link. The link is the one gh gave for that repository key and number in the last answer, https only; the page never sends a link. */
  private async prLink(copy: boolean, rk: string, n: number): Promise<void> {
    if (!/^r\d{1,6}$/.test(rk) || !Number.isInteger(n)) { return; }
    const url = this.d.scan.prUrl(rk, n);
    if (!url || !/^https:\/\/[^\s]+$/.test(url)) { void vscode.window.showInformationMessage(vscode.l10n.t('That pull request link is not available. Refresh and try again.')); return; }
    if (copy) { await vscode.env.clipboard.writeText(url); void vscode.window.showInformationMessage(vscode.l10n.t('Copied the link to pull request #{0}.', n)); return; }
    await vscode.env.openExternal(vscode.Uri.parse(url));
  }

  /** Open a branch on github.com (or its pull request). The host builds the link from the origin remote and checks it: https only, host github.com for a built link; the page sends only a repository key, a branch name and a number. */
  private async branchLink(rk: string, branch: string, n: number): Promise<void> {
    if (!/^r\d{1,6}$/.test(rk) || branch.length > 250) { return; }
    const r = await this.d.scan.branchLink(rk, branch, Number.isInteger(n) && n > 0 ? n : undefined);
    let ok = false;
    try { const u = r.url ? new URL(r.url) : undefined; ok = !!u && u.protocol === 'https:' && !u.username && !u.password; } catch { ok = false; }
    // r.reason is English from the scan (STATUS_REASON_STRINGS): translated here, where it is shown.
    if (!r.url || !ok) { void vscode.window.showInformationMessage(r.reason ? knownMessage(r.reason, hostTr) : vscode.l10n.t('That link is not available.')); return; }
    await vscode.env.openExternal(vscode.Uri.parse(r.url));
  }

  /** Open a repository on github.com. The host built the link from the origin remote while it read the repository; the page sends only the repository key. */
  private async repoLink(rk: string): Promise<void> {
    if (!/^r\d{1,6}$/.test(rk)) { return; }
    const url = this.d.scan.repoUrl(rk);
    if (!url || !/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(url)) { void vscode.window.showInformationMessage(vscode.l10n.t('This repository is not on github.com, or it is not loaded yet.')); return; }
    await vscode.env.openExternal(vscode.Uri.parse(url));
  }

  /** Copy the remove command of a finished worktree. Nothing is run: the user pastes it in a terminal. */
  private async copyRemove(key: string): Promise<void> {
    if (!/^w\d{1,6}$/.test(key)) { return; }
    const r = this.d.scan.removeText(key);
    if (!r) { void vscode.window.showInformationMessage(vscode.l10n.t('That worktree cannot be removed: it is the main checkout or it is locked.')); return; }
    if (r.manual) { void vscode.window.showInformationMessage(vscode.l10n.t('Remove manually: the path or branch name of {0} contains special characters.', r.name)); return; }
    await vscode.env.clipboard.writeText(r.text);
    // The Windows command is PowerShell syntax, so the message names the shell there.
    void vscode.window.showInformationMessage(process.platform === 'win32' ? vscode.l10n.t('Copied the PowerShell remove command for {0}. Run it in a terminal.', r.name)
      : vscode.l10n.t('Copied the remove command for {0}. Run it in a terminal.', r.name));
  }

  /** Copy the page's summary of open work. The text is checked (a string, at most 100000 characters) and only copied; the page shows Copied with the item count. */
  private async copySummary(text: unknown, n: unknown): Promise<void> {
    const count = Number.isInteger(n) && (n as number) >= 0 ? (n as number) : 0;
    if (typeof text !== 'string' || !text || text.length > SUMMARY_MAX_CHARS) { this.post({ type: 'summaryState', state: 'failed' }); return; }
    await vscode.env.clipboard.writeText(text);
    this.post({ type: 'summaryState', state: 'done', n: count });
  }

  /** Leftover branches of one repository, read when the page opens its expander; always answers (the page shows Retry on a reason). */
  private async branches(key: string): Promise<void> {
    if (!/^r\d{1,6}$/.test(key)) { return; }
    const r = await this.d.scan.branches(key);
    this.post({ type: 'branchList', key, list: r.list ?? null, more: r.more ?? 0, reason: r.reason ?? '' });
  }

  /** Copy the delete command of a leftover branch. Nothing is run: the user pastes it in a terminal. */
  private async copyBranch(key: string, i: number): Promise<void> {
    if (!/^r\d{1,6}$/.test(key)) { return; }
    const r = this.d.scan.branchText(key, i);
    if (!r) { void vscode.window.showInformationMessage(vscode.l10n.t('That branch is not available. Open the list again and try again.')); return; }
    if (r.manual) { void vscode.window.showInformationMessage(vscode.l10n.t('Delete manually: the path or branch name of {0} contains special characters.', r.name)); return; }
    await vscode.env.clipboard.writeText(r.text);
    // The Windows command is PowerShell syntax, so the message names the shell there.
    void vscode.window.showInformationMessage(process.platform === 'win32' ? vscode.l10n.t('Copied the PowerShell delete command for branch {0}. Run it in a terminal.', r.name)
      : vscode.l10n.t('Copied the delete command for branch {0}. Run it in a terminal.', r.name));
  }

  private async find(id: string): Promise<void> {
    const q = (this.titles.get(id) ?? '').replace(/\s+/g, ' ').trim().slice(0, FIND_MAX_CHARS);
    if (q) { await this.d.find(q); }
  }

  /** Archive is reversible: the toast offers Undo. */
  private async archive(id: string, on: boolean): Promise<void> {
    await this.d.setArchived(id, on);
    if (!on) { return; }
    const undo = vscode.l10n.t('Undo'); // the answer is compared with the label that was shown, in any language
    const title = this.titles.get(id) || vscode.l10n.t('session');
    const pick = await vscode.window.showInformationMessage(vscode.l10n.t('Archived "{0}".', title), undo);
    if (pick === undo) { await this.d.setArchived(id, false); }
  }
}

/** Register the command that opens the page. */
export function registerOpenWork(ctx: vscode.ExtensionContext, page: OpenWork): void {
  ctx.subscriptions.push(vscode.commands.registerCommand(OPEN_WORK_CMD, () => page.show()));
}
