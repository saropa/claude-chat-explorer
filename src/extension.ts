import * as vscode from 'vscode';
import { hostTr } from './l10nHost';
import { readTabs, workspaceStorageOf } from './stateDb';
import * as fs from 'fs';
import * as path from 'path';
import { ACCT_TIMEOUT_MS, WorkerClient } from './client';
// Codes the page compares to tell a failed search from one with no matches.
import { SEARCH_STATUS } from './searchStatus';
import { runExpand } from './expandRun';
import { GIT_PARTS, GitLive, GitLiveService, GitPart, GitTargets, timedOutLive, withDeadline, TIMED_OUT, GIT_DEADLINE_MS } from './gitLive';
import { CardCounts } from './cardCounts';
import { ChatWork, ChatWorkFacts } from './chatWork';
import { IndexStatus } from './indexStatus';
import { maxResults, pickTotals, Totals } from './maxResults';
import { opts, sortOf } from './msgOpts';
import { gitHint } from './gitMatch';
import { registerDiagnostics } from './diagnostics';
import { ChatExplorerApi, makeApi } from './api';
import { registerFileSessions } from './fileSessionsUi';
import { copyHandover } from './handoverRun';
import { copyResume } from './copyResume';
import { exportChatMd } from './exportMdRun';
import { archiveClosed, archiveTiny } from './archiveTiny';
import { generateTitleFor, regenTitles } from './regenTitlesRun';
import { AutoTitler, autoTitleNow } from './autoTitleRun';
import { AUTO_FALLBACK_KEY, AUTO_KEY, setAutoTitle } from './autoTitleFlag';
import { registerClaudeConfig } from './claudeConfigPanel';
import { BgTasksUi, registerBgTasks } from './bgTaskPanel';
import { DEAD_MSG } from './webviewDead';
import { registerOptions } from './optionsPanel';
import { registerKeepWarm } from './keepWarm';
import { acctPrefsNow, affectsAcctPrefs, setAcctPref } from './acctPrefs';
import { redactAccount } from './acctRedact';
import { keepWarmOn, toggleKeepWarm } from './smPrefs';
import { SM_CMD_ITEMS, SM_CMD_MSG, SM_KEEPWARM_MSG, SM_PREFS_MSG } from './webviewSm';
import { KEEP_WARM_KEY } from './keepWarmSettings';
import { ActivityHost, registerActivity } from './activity';
import { IdleInfo, hasDot, othersWorking, TitleCache } from './activityIdle';
import { registerActivityBrowser } from './activityBrowser';
import { fadeMsOf } from './activityFeed';
import { ProjectScope } from './projectScope';
import { registerUsage } from './usageUi';
import { QueryQueue } from './queryQueue';
import { compile, isEmpty, MIN_QUERY_CHARS, parseQuery, queryChars } from './query';
import { copyId, isSessionId, newSession, openChat } from './resume';
import { noteResume } from './ratePrompt';
import { ArchiveActions, registerArchiveCommands } from './archiveActions';
import { LiveWatcher } from './liveWatcher';
import { createWarner } from './contextWarnUi';
import { sessionsDir, stateMap } from './liveState';
import { Draft, Store } from './store';
import { Compiled, Options, Result } from './types';
import { html, NAME } from './webview';
import { migrateNames } from './migrateNames';
import { OPEN_EDITOR_CMD, registerEditorView } from './editorView';
import { Hub } from './hub';
import { registerHeaderCommands } from './headerCommands';
import { OpenWork, registerOpenWork } from './openWork';
import { Limiter } from './execLimit';
import { realExec } from './wipExec';
import { dotsAnimated } from './dotAnim';
import { searchContextLines } from './ctxLines';
import { currentChat } from './currentChat';
import { WorkScan } from './workScan';
import { WorkPrs } from './workPrs';
import { PrCache } from './wipPrs';
import { checkStaleConfig } from './staleConfigUi';
import { WebSessions } from './webSessions';
import { AUTO_SETTING, BUILD_CMD, DigestService, EXPORT_CMD, OPEN_LINE_CMD, REBUILD_CMD, TIMELINE_CMD } from './digestRun';

const POST_GAP_MS = 100;
const REVEAL_CMD = 'workbench.view.extension.saropaChats'; // opens the Saropa Chats container and its view

type Base = Draft;

const channel = vscode.window.createOutputChannel(NAME);
const log = (msg: string): void => channel.appendLine(`[${new Date().toISOString()}] ${msg}`);
const logErr = (where: string, e: unknown): void => log(`${where}: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);

/** One global limit on git processes: 4 at a time, the Open Work page at most 3 of them, the sidebar first. */
const limiter = new Limiter(4, 3);
const uiExec = limiter.wrap(realExec, 'ui');
/** One global limit on gh processes: 2 at a time (the sidebar first, the page at most 1); the pull request cache is shared by the sidebar and the Open Work page. */
const ghLimiter = new Limiter(2, 1); // the page lane keeps to 1 of the 2 slots, so a sidebar card never waits behind page lookups
const ghUiExec = ghLimiter.wrap(realExec, 'ui');
const prCache = new PrCache();
const prsOn = (): boolean => vscode.workspace.getConfiguration('saropaChats').get('lookupPullRequests') !== false;

const folderPaths = (): string[] => (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
// Everything that surfaces live or nearly-full sessions unasked (Activity view, warnings, badge, status bar, API states) passes through this.
const scope = new ProjectScope(folderPaths);
/** The Open Work page shows one repository: the one of the first workspace folder. */
const firstFolder = (): string[] => folderPaths().slice(0, 1);

class Provider implements vscode.WebviewViewProvider {
  private view?: vscode.WebviewView;
  private progress: { done: number; total: number; subs: number; first: boolean } | null = null;
  private lastPost = 0;
  private readonly queue = new QueryQueue((m) => this.post(m), () => vscode.commands.executeCommand(REVEAL_CMD), logErr);
  watcher?: LiveWatcher; // live state of Claude sessions
  /** The Activity diagram section of this page: told when the page is shown or hidden and when its section is opened or collapsed, so it only polls while it can be seen. */
  activity?: ActivityHost['activity']; // one shape, declared in activity.ts (visibility, open state, the caption click and the settings popover)
  actions?: ArchiveActions;
  web?: WebSessions;
  /** Dead background task counts for the sidebar, and the tab they open. Set once during activation. */
  bgTasks?: BgTasksUi;
  /** True while the sidebar is on screen: its counts are not refreshed otherwise. */
  viewVisible(): boolean { return this.view?.visible === true; }
  digests?: DigestService; // digest commands and the card's digest buttons and links
  private readonly gitLive = new GitLiveService(uiExec, ghUiExec, prCache);
  private readonly work = new ChatWork({
    request: (m) => this.client.request(m as Parameters<WorkerClient['request']>[0], true, true), exec: uiExec, ghExec: ghUiExec, cache: prCache, folders: folderPaths, prsOn,
    tr: hostTr, // without it the card's work badge, receipt tooltips and mention notes stay English
  });
  private readonly counts = new CardCounts({
    request: (m) => this.client.request(m as Parameters<WorkerClient['request']>[0], true, true), folders: folderPaths, log: logErr,
    prsOn: () => vscode.workspace.getConfiguration('saropaChats').get('lookupPullRequests') !== false, post: (m) => this.post(m),
    work: (id) => this.work.resolve(id),
  }, this.gitLive, uiExec);
  private readonly gitTargets = new Map<string, GitTargets>(); // per chat: what a click in its Git section resolves against

  constructor(private readonly store: Store, private readonly client: WorkerClient,
    private readonly status: IndexStatus, private readonly hub: Hub) {
    client.onError = logErr;
    client.onEvent = (m) => this.onWorker(m);
  }

  post(m: unknown): void {
    try { this.view?.webview.postMessage(m).then(undefined, (e) => logErr('post', e)); } catch (e) { logErr('post', e); }
  }

  private onWorker(m: any): void {
    if (m.t === 'log') { log(String(m.msg)); }
    else if (m.t === 'fatal') { log(String(m.message)); this.post({ type: 'error', message: String(m.message) }); }
    else if (m.t === 'progress') { this.indexing(m.done, m.total, m.subs, !!m.first); }
    else if (m.t === 'indexed') { this.indexed(); this.hub.emit('indexed', logErr); }
    else if (m.t === 'changed') { void this.postMeta(); this.hub.emit('changed', logErr); }
  }

  /** Index progress shown in the panel and status bar. */
  private indexing(done: number, total: number, subs: number, first: boolean): void {
    this.progress = { done, total, subs, first: first || !!this.progress?.first };
    this.status.update(done, total, subs);
    const now = Date.now();
    if (now - this.lastPost < POST_GAP_MS && done < total) { return; } // one webview message per file is wasteful
    this.lastPost = now;
    this.post({ type: 'indexing', ...this.progress });
  }

  private indexed(): void {
    const was = this.progress;
    this.progress = null;
    this.status.hide();
    this.post({ type: 'indexed' });
    // The drift line is computed from the index's chats: an early request (at activation) may have found none or timed
    // out, so it is recomputed whenever indexing finishes.
    void this.digests?.syncDrift();
    if (was?.first) {
      const n = was.total - was.subs;
      // Placeholders instead of a template literal, so the sentence can be translated with its counts in any order.
      void vscode.window.showInformationMessage(vscode.l10n.t('Saropa Chats: indexed {0} sessions and {1} subagent files.', n, was.subs));
    }
  }

  /** Pins, tags and dots the worker needs for a search. */
  get searchCtx(): object { return this.ctxMsg; }

  private get ctxMsg() { return { pins: Object.keys(this.store.pins), tags: this.store.tags, dots: this.dotNames }; }

  /** Dot state names of chats that are not idle, for the worker. */
  get dotNames(): { [id: string]: string } { return stateMap(this.watcher?.dots ?? {}); }

  /** Set by the Activity section: called when the dots change so its idle caption follows. */
  idleHook?: () => void;

  /** Push the dot map to the panel. */
  postDots(): void { this.post({ type: 'dots', map: this.watcher?.dots ?? {}, anim: dotsAnimated(), cur: this.currentId() }); this.updateBadge(); }

  /** Blue count badge on the activity-bar icon: this project's sessions waiting for the user; cleared at 0. */
  private updateBadge(): void {
    if (!this.view) { return; }
    const n = Object.values(scope.pick(this.watcher?.dots ?? {})).filter((d) => d.s === 'waiting').length;
    // Whole singular and plural sentences: a language cannot be inflected by swapping single words.
    const tooltip = n === 1 ? vscode.l10n.t('{0} session is waiting for you', n) : vscode.l10n.t('{0} sessions are waiting for you', n);
    this.view.badge = n > 0 ? { value: n, tooltip } : undefined;
  }

  /** The chat of this window: the focused Claude tab, else the last activated tab, else the only live session marked as this window. */
  currentId(): string {
    const w = this.watcher;
    if (!w) { return ''; }
    const t = vscode.window.tabGroups.activeTabGroup?.activeTab;
    const claude = !!t && t.input instanceof vscode.TabInputWebview && /claude/i.test(t.input.viewType);
    return currentChat({ activeLabel: claude ? t!.label : undefined, tabs: w.tabInfo, last: w.lastActive, here: w.hereIds });
  }

  /** The chat being looked at: the active tab is a Claude chat and the window is focused, else ''. */
  viewingId(): string {
    const t = vscode.window.tabGroups.activeTabGroup?.activeTab;
    return vscode.window.state.focused && !!t && t.input instanceof vscode.TabInputWebview && /claude/i.test(t.input.viewType) ? this.currentId() : '';
  }

  /** Clear unread of the chat being looked at. */
  clearViewed(): void { const id = this.viewingId(); if (id) { void this.actions?.markRead(id); } }

  /** Push the number of match lines a result row shows. */
  postCtxLines(): void { this.post({ type: 'ctxlines', n: searchContextLines() }); }

  /** Resume a chat and clear its unread flag. Kept Promise<void>: every existing caller (list, warner, usage, editor view, Open Work, browser view) ignores the outcome. */
  async resume(id: string): Promise<void> { await this.tryResume(id); }

  /** Set in activate (which holds the context): told about each successful resume, for the rating prompt. */
  resumedHook?: () => void;

  /** Same as resume, but resolves whether the chat was opened, for callers that show the outcome themselves (the Activity caption). */
  async tryResume(id: string): Promise<boolean> {
    void this.actions?.markRead(id);
    const opened = await openChat(id, log);
    // Every resume path ends here, and only a successful one counts toward the rating prompt.
    if (opened) { this.resumedHook?.(); }
    return opened;
  }

  async postMeta(): Promise<void> {
    try {
      const pinned = await this.client.request({ t: 'pinned', ids: Object.keys(this.store.pins), subs: this.store.state.subs !== false }, true);
      this.post({ type: 'meta', pins: Object.keys(this.store.pins), tags: this.store.tags, all: this.store.allTags, pinned, arch: [...this.store.archived] });
    } catch (e) { logErr('meta', e); }
  }

  private restore(): void {
    this.post({ type: 'restore', max: maxResults(), state: this.store.state, history: this.store.history, statuses: this.store.statuses,
      archOpen: this.store.archOpen, advOpen: this.store.advOpen, secs: { ...this.store.secOpen, ...this.store.secSize } });
    this.postDots();
    this.web?.announce();
    this.postCtxLines();
    void this.postMeta();
    if (this.progress) { this.post({ type: 'indexing', ...this.progress }); }
    // A reloaded panel starts without the digest drift line: post the last one again.
    this.digests?.postDrift();
    // And the localized digest strings (the page holds the English table until this arrives).
    this.digests?.postText();
    this.queue.setReady(true);
  }

  /** Reveal the panel and run a query in it (held until a new view is ready). */
  showQuery(query: string): Promise<void> { return this.queue.show(query); }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.title = NAME;
    this.updateBadge();
    view.webview.options = { enableScripts: true, localResourceRoots: [] };
    view.webview.html = html(fadeMsOf(vscode.workspace.getConfiguration('saropaChats').get('activity.fadeMs')), hostTr); // hostTr: page text in the display language
    const sub = view.webview.onDidReceiveMessage((m) => { void this.onMessage(m); });
    view.onDidChangeVisibility(() => { if (view.visible) { this.watcher?.poke(); this.bgTasks?.sidebarShown(); } this.activity?.setVisible(view.visible); });
    view.onDidDispose(() => { sub.dispose(); this.queue.setReady(false); this.activity?.setVisible(false); if (this.view === view) { this.view = undefined; } });
    this.activity?.setVisible(view.visible);
    // The script posts 'ready' once its listener is attached; restore() runs then.
  }

  private async onMessage(m: any): Promise<void> {
    try {
      if (!m || typeof m !== 'object') { return; }
      if (m.type === 'ready') { this.restore(); this.activity?.prefs?.(); this.postAcctPrefs(); this.postSmPrefs(); this.bgTasks?.sidebarShown(); } // prefs: the Activity settings popover gets the current values
      // The dead task button (no id: every session) or a row's red count (that session). The tab opening is the visible result.
      else if (m.type === DEAD_MSG.show) { this.bgTasks?.showDead(isSessionId(m.id) ? m.id : ''); }
      else if (m.type === 'status') { this.store.setStatuses(m.checked); }
      else if (m.type === 'draft') {
        this.store.setDraft({ ...this.store.draft, ...opts(m), sort: sortOf(m), query: String(m.query ?? '') });
      } else if (m.type === 'search') { await this.search(m); }
      else if (m.type === 'openEditor') { await vscode.commands.executeCommand(OPEN_EDITOR_CMD, m); }
      else if (m.type === 'cancel') { this.client.cancel(); }
      else if (m.type === 'sessions') { await this.sessions(m); }
      else if (m.type === 'histAdd') { this.histAdd(m); }
      else if (m.type === 'actOpen') { this.activity?.setOpen(!!m.open); this.store.setSecOpen('act', !!m.open); } // the Activity section was opened or collapsed: stop/start polling and remember it
      // A click on the Activity idle caption's "N other chats working" hint: the section picks and opens the busiest other chat and shows the outcome.
      else if (m.type === 'actFocusOther') { await this.activity?.focusOther?.(m.kind); } // kind: the target the caption promised, which the host honors
      // A choice in the Activity section's settings popover: the section validates and writes it, then sends the value in effect back.
      else if (m.type === 'actSet') { await this.activity?.setPref?.(m.key, m.value); }
      // Session Manager menu: Generate session titles. The bulk command shows its own pickers and outcome.
      else if (m.type === 'smRegen') { await vscode.commands.executeCommand('saropaChats.regenTitles'); }
      // A choice in the Account & Usage settings popover: validated and written, then the value in effect is sent back.
      // Session Manager menu: Keep Claude sessions warm item. keepWarm.ts shows the outcome of the change; the reply refreshes the check.
      // Session Manager menu command items: the page sends a key only; the command id comes from the SM_CMD_ITEMS whitelist, so an unknown key does nothing. Each command shows its own outcome.
      else if (m.type === SM_CMD_MSG) { const it = SM_CMD_ITEMS.find((i) => i !== null && i.key === m.key); if (it) { await vscode.commands.executeCommand(it.cmd); } }
      else if (m.type === SM_KEEPWARM_MSG) { await toggleKeepWarm(() => this.postSmPrefs()); }
      else if (m.type === 'acctSet') { await setAcctPref(m.key, m.value, () => this.postAcctPrefs()); }
      // The popover's Open in browser item: the same command as before, which shows its own outcome (the browser opening or a copy-address message).
      else if (m.type === 'actBrowser') { await vscode.commands.executeCommand('saropaChats.activityBrowser'); }
      else if (m.type === 'secSize' && m.name === 'act') { this.store.setSecSize('act', Number(m.px)); } // Activity splitter released: remember the height (0 = reset)
      else if (m.type === 'secOpen' && ['acct', 'sm'].includes(String(m.name))) { this.store.setSecOpen(String(m.name), !!m.open); } // Account & Usage or Session Manager header toggled
      else if (m.type === 'advOpen') { this.store.setAdvOpen(!!m.open); }
      else if (m.type === 'archOpen') { this.store.setArchOpen(!!m.open); }
      else if (m.type === 'acctLoad') { await this.account(); }
      else if (m.type === 'webLoad') { await this.web?.load(); }
      else if (m.type === 'webOpen') { await this.web?.open(m.id); }
      else if (m.type === 'newSession') { await newSession(log); }
      // Clean up button: the command shows the count confirmation, so the click is never silent.
      else if (m.type === 'cleanUp') { await vscode.commands.executeCommand('saropaChats.archiveClosed'); }
      else if (m.type === 'importArchived') { await this.actions?.importArchived(); }
      else { await this.onChatMessage(m); }
    } catch (e) { logErr('message ' + String(m?.type), e); }
  }

  /** Sends the Session Manager menu state (Keep warm on/off) to the page: on load, after a toggle and on any settings change. */
  postSmPrefs(): void { this.post({ type: SM_PREFS_MSG, keepWarm: keepWarmOn() }); }

  /** Last account payload from the worker, unredacted. Kept so a setting flip re-posts without a rescan (turning hide off must bring the email back). Never sent as is. */
  private acctRaw: Record<string, any> | undefined;

  /**
   * Sends the Account & Usage display settings (hide email, screen-share) to the page: on load, after a write and on any settings change.
   * The page never receives hidden fields (see redactAccount), so when a setting flips the data already loaded is re-posted under the new
   * rule: prefs first, so the page's flags are set before the data redraws. The worker's data and the public API are unchanged.
   */
  postAcctPrefs(): void {
    const prefs = acctPrefsNow();
    this.post({ type: 'acctPrefs', ...prefs });
    if (this.acctRaw) { this.post({ type: 'acct', ...redactAccount(this.acctRaw, prefs) }); }
  }

  /** Account & Usage section: ask the worker (soft, so a slow scan never restarts it) and tell the panel. */
  private async account(): Promise<void> {
    try {
      this.acctRaw = await this.client.request({ t: 'acct' }, true, true, ACCT_TIMEOUT_MS);
      // Redact before posting: a hidden email (or name / organization in screen-share mode) must not reach the webview at all.
      this.post({ type: 'acct', ...redactAccount(this.acctRaw ?? {}, acctPrefsNow()) });
    }
    catch (e) { logErr('account usage', e); this.acctRaw = undefined; this.post({ type: 'acct', failed: true }); }
  }

  /** Empty the search history (Clear Search History command) and tell the panel. */
  clearHistory(): void {
    this.store.setHistory([]);
    this.post({ type: 'history', history: [] });
  }

  /** The panel decided a search is worth remembering (Enter, a click on a result, or 2 idle seconds). */
  private histAdd(m: any): void {
    const query = String(m.query ?? '').trim();
    if (!query) { return; }
    this.post({ type: 'history', history: this.store.addHistory({ ...opts(m), query }) });
  }

  /** Chats in scope as rows for the empty query and the no-match list; the reply carries the search number so stale ones are dropped. */
  private async sessions(m: any): Promise<void> {
    try {
      const r = await this.client.request({ t: 'sessions', max: maxResults(), o: opts(m), sort: sortOf(m), folders: folderPaths(), pins: Object.keys(this.store.pins), archived: [...this.store.archived], dots: this.dotNames }, true);
      this.post({ type: 'sessions', sn: m.sn, rows: r?.rows ?? [], total: r?.total ?? 0, arch: r?.arch ?? [], archTotal: r?.archTotal ?? 0, max: r?.max ?? maxResults() });
    } catch (e) { logErr('sessions', e); }
  }

  /** Messages that act on one chat; the id is validated before any use. */
  private async onChatMessage(m: any): Promise<void> {
    const id = m.id;
    if (!isSessionId(id)) { log(`Ignored ${String(m.type)} with invalid id`); return; }
    if (m.type === 'open') { await this.resume(id); }
    else if (m.type === 'read') { await this.actions?.markRead(id); }
    else if (m.type === 'copyId') { await copyId(id, log); }
    else if (m.type === 'handover') { await this.handover(id, String(m.query ?? '')); }
    else if (m.type === 'archive') { await this.actions?.setArchived(id, !!m.on); }
    else if (m.type === 'cardClosed') { this.gitTargets.delete(id); } // a closed card keeps no click targets
    else if (m.type === 'expand') { this.gitTargets.delete(id); this.work.forget(id); await this.expand(id, m); } // a reopened card starts clean
    else if (m.type === 'gitLive' && GIT_PARTS.includes(m.part)) { await this.loadGit(id, m.part as GitPart); }
    else if (m.type === 'counts') { void this.counts.run(id, Number(m.rq) || 0); } // fire and forget: never holds the message loop
    else if (m.type === 'related') { await this.loadRelated(id); }
    else if (m.type === 'gitFile') { await this.openGitFile(id, Number(m.i)); }
    else if (m.type === 'gitPr') { await this.openGitPr(id, Number(m.n)); }
    else if (m.type === 'pin') { await this.store.togglePin(id); await this.postMeta(); }
    else if (m.type === 'tagAdd') { await this.store.addTag(id, String(m.tag ?? '')); await this.postMeta(); }
    else if (m.type === 'tagRemove') { await this.store.removeTag(id, String(m.tag ?? '')); await this.postMeta(); }
    // Digest section of a card: build or rebuild it, open a quoted message at its line, or follow a reference.
    else if (m.type === 'digestBuild') { await this.digests?.rebuild(id); }
    else if (m.type === 'digestMsg') { await this.digests?.openMessage(id, Number(m.i)); }
    else if (m.type === 'digestRef') { await this.digests?.openRef(id, String(m.ref ?? '')); }
    // The drift line's Show Output action: the output channel holds one line per kind of drift with the details.
    else if (m.type === 'digestOutput') { channel.show(true); }
  }

  /** Copy the hand-over note for another page; state reports busy and done to that page. */
  copyNote(id: string, state: (id: string, s: 'busy' | 'done' | '') => void): Promise<void> { return this.handover(id, '', state); }

  /** Copy the "cd <folder> && claude --resume <id>" command of a chat. */
  copyResumeCmd(id: string): Promise<void> {
    return copyResume(id, { cwd: async (cid) => String(await this.client.request({ t: 'chatCwd', chat: cid, folders: folderPaths() }, true, true) ?? ''), log: logErr });
  }

  /** Save one chat as a Markdown file. */
  exportMd(id: string): Promise<void> { return exportChatMd(id, { request: (m) => this.client.request(m as Parameters<WorkerClient['request']>[0], true, true), log: logErr }); }

  private async handover(id: string, query: string, state: (id: string, s: 'busy' | 'done' | '') => void = (cid, s) => this.post({ type: 'handoverState', id: cid, state: s })): Promise<void> {
    await copyHandover(id, query, { request: (m) => this.client.request(m as Parameters<WorkerClient['request']>[0], true, true), roots: folderPaths, log: logErr,
      folders: folderPaths, prsOn: () => vscode.workspace.getConfiguration('saropaChats').get('lookupPullRequests') !== false,
      gitLive: this.gitLive, work: (cid) => this.work.resolve(cid), state });
  }

  /** Load one part of a chat card (git, wt, unc or unp) and post it; the git part posts its first step (branch, counts) before the PR step; a deadline or failure posts a one-line state. */
  private async loadGit(id: string, part: GitPart): Promise<void> {
    let facts: ChatWorkFacts | undefined;
    const post = (live: GitLive, t?: GitTargets): void => {
      if (t) { this.gitTargets.set(id, { ...this.gitTargets.get(id), ...t, ...(facts?.urls.size ? { urls: new Map([...facts.urls, ...(t.urls ?? [])]) } : {}) }); }
      this.post({ type: 'gitLive', id, part, data: part === 'git' && facts?.view ? { ...live, work: facts.view } : live });
    };
    try {
      let cwd: string | typeof TIMED_OUT = '';
      const w = await withDeadline(this.work.resolve(id), GIT_DEADLINE_MS);
      if (w !== TIMED_OUT) { facts = w; cwd = w.cwd; }
      if (!cwd) { cwd = await withDeadline(this.client.request({ t: 'chatCwd', chat: id, folders: folderPaths() }, true, true), GIT_DEADLINE_MS); }
      const prs = vscode.workspace.getConfiguration('saropaChats').get('lookupPullRequests') !== false;
      if (cwd === TIMED_OUT) { post(timedOutLive()); return; }
      const r = await this.gitLive.load(typeof cwd === 'string' ? cwd : '', part, prs, (p) => post(p.live, p.targets), facts?.hint);
      post(r.live, r.targets);
    } catch (e) {
      logErr('git section ' + part, e);
      // Posted in English: the page translates it (msgKnown) where it is shown.
      post(timedOutLive('error', 'Could not read git state'));
    }
  }

  private readonly relBusy = new Set<string>();

  /** Related chats of one chat, asked when its section is opened; one request per chat at a time (a soft request: a stall fails this card only). */
  private async loadRelated(id: string): Promise<void> {
    if (this.relBusy.has(id)) { return; }
    this.relBusy.add(id);
    try {
      const r = await this.client.request({ t: 'related', chat: id }, true, true);
      // The failure reason is posted in English (an ERROR_STRINGS entry): the page translates it where it is shown.
      if (Array.isArray(r)) { this.post({ type: 'related', id, related: r }); } else { this.post({ type: 'relatedFailed', id, reason: 'This session is not indexed yet' }); }
    } catch (e) {
      logErr('related chats', e);
      // Posted in English: the page translates it where it is shown.
      this.post({ type: 'relatedFailed', id, reason: 'Could not load related sessions' });
    } finally { this.relBusy.delete(id); }
  }

  /** Open a changed file listed in a Git section (resolved from the last load, never from a path the panel sent). */
  private async openGitFile(id: string, i: number): Promise<void> {
    const t = this.gitTargets.get(id), f = t?.files?.[i];
    if (!t || !f) { return; }
    const p = path.resolve(t.top, f.p);
    if (!p.startsWith(t.top + path.sep)) { return; }
    // A file that cannot be opened gets a translated notice, so the click is never silent.
    try { await vscode.window.showTextDocument(vscode.Uri.file(p)); } catch { void vscode.window.showInformationMessage(vscode.l10n.t('That file is not available (it may be deleted).')); }
  }

  /** Open a pull request page from the Git section. */
  private async openGitPr(id: string, n: number): Promise<void> {
    const u = this.gitTargets.get(id)?.urls?.get(n);
    if (u) { await vscode.env.openExternal(vscode.Uri.parse(u)); }
  }

  private async expand(id: string, m: any): Promise<void> {
    await runExpand(this.client, id, m, this.ctxMsg, (x) => this.post(x), logErr);
  }

  /** Compile the query, or post the empty or error outcome and return undefined. */
  private async prepare(query: string, o: Options, base: Base, sn: number): Promise<Compiled | undefined> {
    if (!query) {
      this.client.cancel();
      this.store.setState({ ...base, results: [], searched: '' });
      this.post({ type: 'results', sn, results: [], searched: '' });
      return undefined;
    }
    const hint = gitHint(parseQuery(query).tokens);
    if (hint || queryChars(query, o) < MIN_QUERY_CHARS) {
      this.client.cancel();
      this.post({ type: 'short', sn, message: hint });
      return undefined;
    }
    let compiled;
    try { compiled = compile(query, o); } catch (e) {
      this.post({ type: 'error', sn, message: (e as Error).message });
      return undefined;
    }
    if (isEmpty(compiled)) { this.post({ type: 'results', sn, results: [], searched: '' }); return undefined; }
    return compiled;
  }

  private async search(m: any): Promise<void> {
    this.gitTargets.clear(); // a new list: old cards' click targets are stale
    const query = String(m.query ?? '').trim();
    const o = opts(m);
    const base: Base = { ...o, sort: sortOf(m), query };
    const sn = Number(m.sn) || 0;
    if (!(await this.prepare(query, o, base, sn))) { return; }
    this.post({ type: 'start', sn });
    const folders = (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
    this.client.search({ query, o, folders, max: maxResults(), ...this.ctxMsg, archived: [...this.store.archived] }, (w) => this.onSearchMsg(w, base, sn),
      // A timeout sends no worker message, so it is reported here, the same way as any other failed search.
      (why) => { if (why === 'timeout') { this.searchFailed(SEARCH_STATUS.timedOut, base, sn); } });
  }

  /** Forward worker batches as they come (stamped with the search number); the final message saves state. */
  private onSearchMsg(w: any, base: Base, sn: number): void {
    if (w.t === 'batch') { this.post({ type: 'batch', sn, results: w.results, done: w.done, total: w.total, totals: pickTotals(w) }); }
    // Every worker failure arrives as this message (its own error, a crash, a worker that is gone): the client sends one before ending the job.
    else if (w.t === 'error') { logErr('search', w.message); this.searchFailed(SEARCH_STATUS.failed, base, sn); }
    else if (w.t === 'done') { void this.finish(w.results, base, sn, pickTotals(w)); }
  }

  /**
   * Report a search that ended without an answer. The code is posted untranslated because the page compares it.
   * It is saved too: otherwise a panel rebuilt from state shows the previous search's results under the failed query.
   */
  private searchFailed(searched: string, base: Base, sn: number): void {
    this.post({ type: 'results', sn, results: [], searched });
    try { this.store.setState({ ...base, results: [], searched }); } catch (e) { logErr('save search', e); }
  }

  private async finish(results: Result[], base: Base, sn: number, totals: Totals): Promise<void> {
    const searched = results.length ? '' : SEARCH_STATUS.noMatches;
    this.post({ type: 'done', sn, results, searched, totals });
    try { this.store.setState({ ...base, results, searched, totals }); } catch (e) { logErr('save search', e); }
  }
}

let client: WorkerClient | undefined;
let store: Store | undefined;
let done = false; // set at the end of activate()

export function activate(ctx: vscode.ExtensionContext): ChatExplorerApi {
  const dir = ctx.globalStorageUri.fsPath;
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { logErr('create storage folder', e); } // the worker retries
  client = new WorkerClient(dir);
  const status = new IndexStatus();
  // Must run before Store is built so renamed state keys (pins, archive, tags, history) are already in place.
  migrateNames(ctx, logErr);
  store = new Store(ctx, (e) => logErr('save state', e));
  const hub = new Hub();
  const provider = new Provider(store, client, status, hub);
  const changed = () => { void provider.postMeta(); hub.emit('archived', logErr); };
  provider.actions = new ArchiveActions(store, ctx.globalStorageUri.fsPath, { changed, rebuild: () => provider.watcher?.rebuild() });
  provider.web = new WebSessions(ctx, (m) => provider.post(m), logErr);
  // Wired here because the prompt needs the context. Not awaited: an unanswered message must not delay the resume.
  provider.resumedHook = () => { void noteResume(ctx, log); };
  const warner = createWarner(ctx, { request: (m, bg) => client!.request(m as Parameters<WorkerClient['request']>[0], bg), open: (id) => provider.resume(id), log, copyNote: (id) => provider.copyNote(id, () => undefined) });
  // Session titles of chats with no open tab, from the worker index (the existing 'apiChat' request carries the title): one soft request
  // per id, cached for 5 min (TitleCache's default TTL); a miss is retried at most every 30 s. A new or changed title re-sends the idle
  // caption. Created before the auto-titler so its rename callback can update it; `activity` is only called later, once it is bound.
  const titles = new TitleCache(async (id) => {
    const b = await client!.request({ t: 'apiChat', id }, true, true);
    // A reply without a string title (chat not indexed yet, or a timeout's undefined) is a miss, retried later.
    return b && typeof b.title === 'string' ? b.title : undefined;
  }, () => activity.idle());
  // titles.set: a rename by the auto-titler shows in the Activity caption at once instead of after the 5 min title refresh.
  const titler = new AutoTitler(ctx.globalState, logErr, (id, title) => { log(`auto-title: ${id} -> ${title}`); titles.set(id, title); provider.watcher?.poke(); void provider.postMeta(); hub.emit('changed', logErr); activity.idle(); }, (dir) => scope.hasDir(dir)); // writes only into this project's transcript folders
  provider.watcher = new LiveWatcher({ dir: sessionsDir(), tabs: async () => { const r = await readTabs(workspaceStorageOf(ctx.globalStorageUri.fsPath), folderPaths()); return r.ok ? r : undefined; },
    viewing: () => provider.viewingId(), unread: () => store!.unread, saveUnread: (u) => store!.setUnread(u), log,
    onChange: () => { provider.postDots(); provider.idleHook?.(); hub.emit('dots', logErr); }, onLive: (ids) => scope.fanOut(ids, (mine) => { void warner.check(mine); }, (mine) => titler.onLive(mine)) }); // warnings and auto-titles: this project's sessions only
  ctx.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration('saropaChats.search.contextLines')) { provider.postCtxLines(); } }));
  // Settings UI or settings.json edits of the hide-email or screen-share setting reach the open page too (and re-post the account data redacted to match).
  ctx.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => { if (affectsAcctPrefs(e)) { provider.postAcctPrefs(); } }));
  // Keep warm changed from Settings UI, settings.json or elsewhere: the menu check follows.
  ctx.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration(KEEP_WARM_KEY)) { provider.postSmPrefs(); } }));
  /** A chat's title: the open tab's title when there is one (synchronous, and what the user sees), else the cached index title ('' until it arrives). */
  // No id (no followed chat): no title and no lookup. An empty tab title falls through (||) to the index title as well.
  const titleOfChat = (id: string): string => (id ? provider.watcher?.tabInfo.find((t) => t.id === id)?.title || titles.get(id) : '');
  // The Activity view (sidebar and browser) sees only this project's sessions: every id and dot it gets passes through the scope.
  const actCurrent = (): string => scope.one(provider.currentId());
  const actLive = (): string[] => scope.filter(provider.watcher?.liveIds ?? []);
  const actDots = () => scope.pick(provider.watcher?.dots ?? {});
  // What the Activity idle caption says about the followed chat: its title, its whole dot (primary state plus `also`, so background
  // tasks hidden behind waiting/unread still show), and how many other chats are working.
  const idleInfoOf = (id: string): IdleInfo => {
    const dots = actDots(); // also bounds the "N other chats working" count to this project
    // followed: a chat is followed AND still has a dot. currentId can return a stale "last active" chat whose tab and process are gone (or
    // a deleted one); such an id has no dot, so it is not a click target (the click would resume a chat the caption no longer describes).
    // An untitled chat with a dot still counts: the host click handler keys on the id too (focusTarget).
    return { title: titleOfChat(id), dot: id ? dots[id] : undefined, others: othersWorking(dots, id), followed: hasDot(dots, id) }; // hasDot: the same test the click uses (focusTarget), so label and click agree
  };
  // The click-to-focus wiring of the idle caption: the same dots and titles as the caption, and the same resume as a click in the session list.
  const activity = registerActivity(ctx, actCurrent, (m) => provider.post(m), provider, actLive, log, idleInfoOf,
    { dots: actDots, titleOf: titleOfChat, open: (id) => provider.tryResume(id) });
  // Dot changes re-send the Activity idle caption, and first trim the title cache to the live chats plus the followed one, so it never
  // grows with every chat seen in the session (the followed chat is kept even when not live: its caption still shows its title).
  provider.idleHook = () => { titles.prune([...(provider.watcher?.liveIds ?? []), provider.currentId()]); activity.idle(); };
  // The browser view shows this project's live chats with the pane's colours; titles come from the open tabs' (truncated) titles.
  registerActivityBrowser(ctx, { book: activity.book, files: activity.files, currentId: actCurrent, liveIds: actLive, titleOf: (id) => provider.watcher?.tabInfo.find((t) => t.id === id)?.title ?? '', focusChat: (id) => provider.resume(id), log });
  const tabMoved = () => { provider.clearViewed(); provider.postDots(); provider.watcher?.poke(); activity.poke(); };
  ctx.subscriptions.push(vscode.window.tabGroups.onDidChangeTabs(tabMoved), vscode.window.tabGroups.onDidChangeTabGroups(tabMoved));
  ctx.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration('saropaChats.animateDots')) { provider.postDots(); hub.emit('dots', logErr); } }));
  ctx.subscriptions.push(vscode.window.onDidChangeWindowState((s) => { if (s.focused) { provider.clearViewed(); provider.watcher?.poke(); } }), { dispose: () => provider.watcher?.dispose() }, ...registerArchiveCommands(provider.actions));
  ctx.subscriptions.push(channel, status,
    vscode.commands.registerCommand('saropaChats.clearHistory', () => {
      provider.clearHistory();
      void vscode.window.showInformationMessage(vscode.l10n.t('Search history cleared'));
    }),
    vscode.window.registerWebviewViewProvider('saropaChats.view', provider,
      { webviewOptions: { retainContextWhenHidden: true } }));
  registerOptions(ctx, logErr);
  registerClaudeConfig(ctx, logErr);
  // Background Tasks tab; "Open session" resumes exactly like a click in the session list.
  // The same registration feeds the sidebar's dead task counts, so both views share one scan.
  provider.bgTasks = registerBgTasks(ctx, { open: (id) => provider.resume(id), folders: folderPaths, log: logErr, sidebar: { post: (m) => provider.post(m), visible: () => provider.viewVisible() } });
  const autoCfg = () => vscode.workspace.getConfiguration();
  registerKeepWarm(ctx, logErr); // installs or removes the keep-warm Stop hook to match saropaChats.keepWarm.enabled
  const syncAuto = () => { void vscode.commands.executeCommand('setContext', 'saropaChats.autoTitleEnabled', autoTitleNow(ctx.globalState)); };
  const extPkg = vscode.extensions.getExtension('saropa.claude-chat-explorer')?.packageJSON as { version?: string; contributes?: { configuration?: { properties?: Record<string, unknown> } | Array<{ properties?: Record<string, unknown> }> } } | undefined;
  log(`activate: version ${extPkg?.version ?? 'unknown'}, ${AUTO_KEY} in manifest: ${(Array.isArray(extPkg?.contributes?.configuration) ? extPkg.contributes.configuration.some((c) => c.properties?.[AUTO_KEY] !== undefined) : (extPkg?.contributes?.configuration as { properties?: Record<string, unknown> } | undefined)?.properties?.[AUTO_KEY] !== undefined)}, path ${ctx.extensionPath}`);
  // Window registry older than this build (extension-host-only upgrade): warn once and offer a reload; never blocks activation.
  try { checkStaleConfig(extPkg?.contributes?.configuration, log); } catch (e) { logErr('stale config check', e); }
  syncAuto();
  ctx.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => {
    if (!e.affectsConfiguration(AUTO_KEY)) { return; }
    const set = autoCfg().inspect(AUTO_KEY);
    if (typeof (set?.workspaceValue ?? set?.globalValue) === 'boolean') { void ctx.globalState.update(AUTO_FALLBACK_KEY, undefined); }
    syncAuto();
  }),
    ...[['saropaChats.autoTitleOn', true], ['saropaChats.autoTitleOff', false]].map(([cmd, on]) => vscode.commands.registerCommand(cmd as string, async () => {
      const viaSettings = await setAutoTitle(on as boolean, (v) => autoCfg().update(AUTO_KEY, v, vscode.ConfigurationTarget.Global), (v) => ctx.globalState.update(AUTO_FALLBACK_KEY, v), (e) => logErr('autoTitle toggle', e));
      syncAuto();
      if (viaSettings) {
        // One literal per branch: the extractor only reads a literal first argument.
        void vscode.window.showInformationMessage(on ? vscode.l10n.t('Auto-title sessions is on. New sessions get an emoji and a title after your first prompt.') : vscode.l10n.t('Auto-title sessions is off.'));
        return;
      }
      // The translated label is kept in a variable because the picked button is compared to it.
      const reload = vscode.l10n.t('Reload Window');
      // Whole sentences for on and off: "on"/"off" inserted into one sentence cannot be translated.
      const saved = on ? vscode.l10n.t('Auto-title sessions is on. Saved in the extension because VS Code settings could not be written; reload the window to use the Settings page.')
        : vscode.l10n.t('Auto-title sessions is off. Saved in the extension because VS Code settings could not be written; reload the window to use the Settings page.');
      void vscode.window.showInformationMessage(saved, reload)
        .then((pick) => (pick === reload ? vscode.commands.executeCommand('workbench.action.reloadWindow') : undefined));
    })));
  const usageRows = async () => (await client!.request({ t: 'usage' }, true, true)) ?? [];
  // Shared dependencies of both bulk-archive commands (single source, so skip rules cannot drift).
  const tinyDeps = { rows: usageRows, archived: () => store!.archived, pins: () => Object.keys(store!.pins), dots: () => provider.dotNames,
    archive: (ids: string[]) => provider.actions!.archiveMany(ids) };
  // Shared by the bulk and the single-session title commands (one refresh path after a write).
  const regenDeps = { currentId: () => provider.currentId(), liveIds: () => provider.watcher?.liveIds ?? [], refresh: () => { provider.watcher?.poke(); void provider.postMeta(); hub.emit('changed', logErr); }, log: logErr };
  ctx.subscriptions.push(
    ...[['saropaChats.copyResume', (id: string) => provider.copyResumeCmd(id)], ['saropaChats.exportChatMarkdown', (id: string) => provider.exportMd(id)]].map(([cmd, fn]) =>
      vscode.commands.registerCommand(cmd as string, (arg?: { id?: unknown }) => (isSessionId(arg?.id) ? (fn as (id: string) => Promise<void>)(arg.id) : undefined))),
    // Command ids keep "regen" (renamed to "Generate" in titles only) so existing keybindings keep working.
    vscode.commands.registerCommand('saropaChats.regenTitles', () => regenTitles(regenDeps, channel)),
    // Row context menu (arg carries the row's id): generate the title of that one session.
    vscode.commands.registerCommand('saropaChats.generateTitle', (arg?: { id?: unknown }) => (isSessionId(arg?.id) ? generateTitleFor(arg.id, regenDeps, channel) : undefined)),
    vscode.commands.registerCommand('saropaChats.archiveTiny', () => archiveTiny(tinyDeps)),
    // Clean up button: archive everything that is not open or pinned.
    vscode.commands.registerCommand('saropaChats.archiveClosed', () => archiveClosed(tinyDeps)));
  // Chat digests: the worker gathers and saves, this service runs the AI and the commands; the store is beside the records.
  const digests = new DigestService({
    request: (m, t) => client!.request(m as Parameters<WorkerClient['request']>[0], true, true, t),
    storage: dir,
    // Running and waiting chats are mid-turn: the automatic rebuild leaves them alone.
    busy: () => new Set(Object.entries(provider.watcher?.dots ?? {}).filter(([, d]) => d.s === 'running' || d.s === 'waiting').map(([id]) => id)),
    post: (m) => provider.post(m), log: logErr, setQuery: (q) => { void provider.showQuery(q); },
  });
  provider.digests = digests;
  digests.syncAuto();
  // The panel's drift line comes from the stored digests' flags, so it is shown again after a window reload.
  void digests.syncDrift();
  ctx.subscriptions.push({ dispose: () => digests.dispose() },
    vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration('saropaChats.' + AUTO_SETTING)) { digests.syncAuto(); } }),
    vscode.commands.registerCommand(BUILD_CMD, () => digests.buildAll()),
    vscode.commands.registerCommand(EXPORT_CMD, () => digests.export()),
    // The decisions timeline reads every stored digest; it starts no AI call.
    vscode.commands.registerCommand(TIMELINE_CMD, () => digests.timeline()),
    // The timeline's session-file links: the same opener (and 50 MB check) as the card's Message links; arguments are checked there.
    vscode.commands.registerCommand(OPEN_LINE_CMD, (id: unknown, line: unknown) => digests.openLine(id, line)),
    // The row menu passes the chat; the command palette has no chat to pass, so it is hidden there.
    vscode.commands.registerCommand(REBUILD_CMD, (arg?: { id?: unknown }) => (isSessionId(arg?.id) ? digests.rebuild(arg.id) : undefined)));
  registerUsage(ctx, { rows: usageRows, resume: (id) => provider.resume(id), log: logErr, onIndex: (fn) => { ctx.subscriptions.push(hub.on('indexed', fn), hub.on('changed', fn), hub.on('archived', fn)); },
    inProject: (dir) => scope.hasDir(dir), archived: () => store!.archived,
    // The list must show what the item counted: this project, no query, any date. Saved too, so a view that opens now restores the same.
    showNearly: async () => {
      await vscode.commands.executeCommand(REVEAL_CMD);
      store!.setDraft({ ...store!.draft, query: '', all: false, when: 'any', last: 0 });
      store!.setStatuses(['nearly']);
      provider.post({ type: 'showNearly' });
    } });
  // Adding or removing a workspace folder changes which sessions the badge counts.
  const folderWatch = vscode.workspace.onDidChangeWorkspaceFolders?.(() => provider.postDots());
  if (folderWatch) { ctx.subscriptions.push(folderWatch); }
  registerHeaderCommands(ctx, { reveal: () => vscode.commands.executeCommand(REVEAL_CMD), post: (m) => provider.post(m), sort: () => store!.draft.sort, statuses: () => store!.statuses, setStatuses: (c) => store!.setStatuses(c) });
  registerEditorView(ctx, { client, ctxMsg: () => provider.searchCtx, archived: () => [...store!.archived], log: logErr, resume: (id) => provider.resume(id) },
    () => ({ ...store!.draft, statuses: store!.statuses }));
  const fileSessions = registerFileSessions(ctx, { client, log: logErr, pins: () => Object.keys(store!.pins), dots: () => provider.dotNames,
    showQuery: (q) => provider.showQuery(q), onIndex: (fn) => { ctx.subscriptions.push(hub.on('indexed', fn), hub.on('changed', fn)); } });
  registerOpenWork(ctx, new OpenWork(ctx, hub, { softRequest: (m) => client!.request(m as Parameters<WorkerClient['request']>[0], true, true), pins: () => Object.keys(store!.pins),
    archived: () => [...store!.archived], dots: () => provider.watcher?.dots ?? {}, resume: (id) => provider.resume(id), copyNote: (id, state) => provider.copyNote(id, state),
    setArchived: (id, on) => provider.actions!.setArchived(id, on), setPinned: (id, on) => provider.actions!.setPinned(id, on), find: (q) => provider.showQuery(q), poke: () => provider.watcher?.poke(), log: logErr,
    scan: new WorkScan({ exec: realExec, limiter, workspace: firstFolder, log: logErr, prsOn, prs: new WorkPrs({ exec: realExec, limiter: ghLimiter, cache: prCache, log: logErr }) }), workspace: firstFolder, prsOn }));
  registerDiagnostics(ctx, (m, bg) => client!.request(m as Parameters<WorkerClient['request']>[0], bg), String(ctx.extension?.packageJSON?.version ?? 'unknown'), () => done, () => provider.watcher?.info, () => provider.watcher, () => warner.atOrAbove80);
  provider.watcher.start();
  done = true;
  log(`activated ${String(ctx.extension?.packageJSON?.version ?? 'unknown')}`);
  client.start(); // indexing runs in the worker; activation never waits for it
  return makeApi(fileSessions, client, { pins: () => Object.keys(store!.pins), archived: () => [...store!.archived], tags: () => store!.tags, dots: () => scope.pick(provider.dotNames) }); // live states: this project's sessions only
}

export async function deactivate(): Promise<void> {
  try { await store?.flush(); } catch (e) { logErr('save state', e); }
  await client?.dispose();
}
