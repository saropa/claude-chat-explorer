/**
 * Host side of background tasks: the Background Tasks editor tab, the counts shown in the sidebar, their refresh timer
 * and the actions of the tab (open the session, copy a stop instruction, kill a shell task, dismiss, restore).
 * Kill is the only action that ends anything, and only after a modal confirmation naming the process (see bgTaskKill.ts).
 */
import * as path from 'path';
import * as vscode from 'vscode';
import { Worker } from 'worker_threads';
import { BgTaskFeed, deadCounts, FeedMessage, ScanWorker, ViewRow } from './bgTaskFeed';
import { findTarget, killConfirmed, queryOf } from './bgTaskKill';
import { confirmModal } from './confirmModal';
import { runProgram, takeSnapshot } from './procInfo';
import { bgTasksHtml } from './bgTaskHtml';
import { idLines } from './bgTaskIds';
import { needsSample, planUsage } from './bgTaskUsage';
import { usageLines, UsageText } from './bgTaskUsageLines';
import { sampleUsage, staticView, UsageResult, UsageView } from './procUsage';
import { checkOpen } from './bgTaskOpen';
import { projectsRoot } from './files';
import { hostTr } from './l10nHost';
import { sessionsDir } from './liveState';
import { localize, msgFill } from './l10nTable';
import { projectDirsOf } from './projectScope';
import { isSessionId } from './sessionId';
import { BG_TASK_STRINGS } from './stringsBgTasks';
import { DEAD_MSG } from './webviewDead';

export const BG_TASKS_CMD = 'saropaChats.backgroundTasks';
const PANEL_REFRESH_MS = 30000; // while the tab is visible; a scan after the first one only reads new bytes
const SIDEBAR_REFRESH_MS = 60000; // while only the sidebar is visible: its counts need less freshness than the list
const CACHE_FILE = 'bgTasksCache.json';
const DISMISSED_KEY = 'saropaChats.dismissedBgTasks'; // globalState: tasks belong to no one workspace

export interface BgTaskDeps {
  open: (id: string) => Promise<void>;
  /** The workspace folders of this window: the one definition of "current project" the session list uses (ProjectScope). */
  folders: () => readonly string[];
  log: (where: string, e: unknown) => void;
  sidebar: { post: (m: unknown) => void; visible: () => boolean };
  spawn?: () => ScanWorker; // the checks pass a fake; the extension uses the real worker thread
}
export interface BgTasksUi {
  /** The sidebar page was loaded or shown: send it the counts and refresh them if they are old. */
  sidebarShown: () => void;
  /** Opens the tab on the dead or probably dead tasks; `session` limits it to one session ('' means all). */
  showDead: (session: string) => void;
}
/** What the tab is limited to; null shows every task. */
type Focus = { session: string } | null;

export function registerBgTasks(ctx: vscode.ExtensionContext, d: BgTaskDeps): BgTasksUi {
  let panel: vscode.WebviewPanel | undefined;
  let focus: Focus = null;

  /** The real scan worker. Its cache file makes the first scan after a restart quick. */
  const spawn = (): ScanWorker => {
    const cache = ctx.globalStorageUri ? path.join(ctx.globalStorageUri.fsPath, CACHE_FILE) : undefined;
    return new Worker(path.join(__dirname, 'bgTaskWorker.js'), { workerData: { root: projectsRoot(), sessions: sessionsDir(), cache } });
  };
  // A task is "current" when its transcript folder is one of this window's project folders: the same rule as the session list.
  const feed = new BgTaskFeed(d.spawn ?? spawn, {
    get: () => ctx.globalState.get<string[]>(DISMISSED_KEY, []),
    set: (keys) => ctx.globalState.update(DISMISSED_KEY, keys),
  }, d.log, (r) => projectDirsOf(d.folders()).has(r.projectDir));

  const post = (m: object) => { panel?.webview.postMessage(m).then(undefined, (e) => d.log('background tasks post', e)); };

  /** Name of the scope shown: the window's folder names, '' when no folder is open. Named in the button and the tab. */
  const scopeName = (): string => d.folders().map((f) => path.basename(f)).filter(Boolean).join(', ');

  /** Sends the sidebar its counts for the current project only; before the first result its button stays hidden. */
  const postCounts = () => {
    const r = feed.result();
    if (r) { d.sidebar.post({ type: DEAD_MSG.counts, ...deadCounts(r.rows), scope: scopeName() }); }
  };

  // The tab gets everything (a result carries the scope name); the sidebar only cares when there are new counts.
  feed.listen((m: FeedMessage) => { post(m.type === 'result' ? { ...m, scope: scopeName() } : m); if (m.type === 'result') { postCounts(); } });

  /**
   * Opens a task's session only when it would show content. A missing or empty transcript is never opened (that was the
   * blank session): the reason and the file path are shown instead. A session of another project is opened only when
   * the user confirms, because it can open blank in this window. Resolves true when the session was opened.
   */
  const openChecked = async (row: ViewRow): Promise<boolean> => {
    const v = await checkOpen(row, projectDirsOf(d.folders()));
    if (!v.ok && v.reason !== 'otherProject') {
      void vscode.window.showErrorMessage(hostTr(v.reason === 'missing' ? BG_TASK_STRINGS.openMissing : BG_TASK_STRINGS.openEmpty, row.session, row.transcript));
      return false;
    }
    if (!v.ok) {
      const anyway = hostTr(BG_TASK_STRINGS.openAnyway);
      const pick = await vscode.window.showWarningMessage(hostTr(BG_TASK_STRINGS.openOtherProject, row.session, row.transcript), anyway);
      if (pick !== anyway) { return false; } // dismissed: nothing opens
    }
    await d.open(row.session);
    return true;
  };

  // ---- Usage (CPU, RAM, network) ----
  // Sampled only when asked (Details expanded, Refresh usage, Copy details, the Kill dialog): there is no timer anywhere
  // in this block. Requests run one at a time so two clicks never start two PowerShell processes together.
  const USAGE_CACHE_MAX = 20;   // views kept for Copy details; small, and the oldest goes first
  const USAGE_FRESH_MS = 60000; // a copy within this time of a reading reuses it instead of sampling again
  const usageCache = new Map<string, UsageView>();
  const usageRuns = new Map<string, Promise<UsageText>>(); // one reading per task at a time: a second click joins it
  let usageQueue: Promise<unknown> = Promise.resolve();

  /** Words for a failed reading, shown instead of numbers. */
  const usageFailText = (r: Extract<UsageResult, { ok: false }>): string =>
    r.reason === 'platform' ? hostTr(BG_TASK_STRINGS.useFailPlatform, r.detail) : r.reason === 'parse' ? hostTr(BG_TASK_STRINGS.useFailParse) : hostTr(BG_TASK_STRINGS.useFailError, r.detail);

  /**
   * Reads the usage of one task now. A task with nothing to read (no verified session, no matched process) answers from
   * the reasons alone and starts no process. The row comes from the scan, never from the page. Never throws.
   */
  const readUsage = (key: string): Promise<UsageText> => {
    const row = feed.result()?.rows.find((r) => r.key === key);
    if (!row) { return Promise.resolve({ state: 'failed', message: hostTr(BG_TASK_STRINGS.taskGone) }); }
    const plan = planUsage(row);
    if (!needsSample(plan)) { const view = staticView(plan.taskWhy, plan.sessionWhy, Date.now()); usageCache.set(key, view); return Promise.resolve({ state: 'done', view }); }
    const running = usageRuns.get(key);
    if (running) { return running; }
    const p = usageQueue.then(() => sampleUsage(plan.req, plan.taskWhy, plan.sessionWhy)).then((res): UsageText => {
      if (!res.ok) { return { state: 'failed', message: usageFailText(res) }; }
      usageCache.set(key, res.view);
      if (usageCache.size > USAGE_CACHE_MAX) { usageCache.delete(usageCache.keys().next().value as string); }
      return { state: 'done', view: res.view };
    }).catch((e): UsageText => { d.log('background tasks usage', e); return { state: 'failed', message: (e as Error).message }; })
      .finally(() => { usageRuns.delete(key); });
    usageRuns.set(key, p);
    usageQueue = p;
    return p;
  };

  /** The usage lines of one task as text, from a recent reading when there is one; `fresh` always reads again (the Kill dialog must show the present). */
  const usageText = async (key: string, fresh = false): Promise<string[]> => {
    const cached = usageCache.get(key);
    const u: UsageText = !fresh && cached && Date.now() - cached.at < USAGE_FRESH_MS ? { state: 'done', view: cached } : await readUsage(key);
    return usageLines(u, localize(BG_TASK_STRINGS, hostTr), msgFill);
  };

  /** Page asked for a reading: tell it sampling started, then send the result or the failure. */
  const sendUsage = async (key: string) => {
    post({ type: 'usageState', key, state: 'sampling' });
    const u = await readUsage(key);
    post({ type: 'usageState', key, ...u });
  };

  /** Copies the identifiers of one task as text lines, the same lines the tab shows, followed by its usage. */
  const copyDetails = async (key: string) => {
    const row = feed.result()?.rows.find((r) => r.key === key); // the row comes from the scan, never from the page
    if (!row) { void vscode.window.showWarningMessage(hostTr(BG_TASK_STRINGS.taskGone)); return; }
    try {
      const text = [...idLines(row, localize(BG_TASK_STRINGS, hostTr), msgFill), ...await usageText(key)];
      await vscode.env.clipboard.writeText(text.join('\n'));
      void vscode.window.showInformationMessage(hostTr(BG_TASK_STRINGS.detailsCopied));
    } catch (e) {
      d.log('background tasks copy', e);
      void vscode.window.showErrorMessage(hostTr(BG_TASK_STRINGS.copyFailed, (e as Error).message));
    }
  };

  /** Copies the sentence that asks Claude to stop the task, then opens its session so it can be pasted there. */
  const copyStop = async (key: string) => {
    // The id comes from the scan result, never from the page, so only a real task can reach the clipboard.
    const row = feed.result()?.rows.find((r) => r.key === key);
    if (!row) { void vscode.window.showWarningMessage(hostTr(BG_TASK_STRINGS.taskGone)); return; }
    try {
      // A scheduled job is removed, not stopped, so it gets its own sentence.
      await vscode.env.clipboard.writeText(hostTr(row.kind === 'cron' ? BG_TASK_STRINGS.stopCron : BG_TASK_STRINGS.stopTask, row.id));
    } catch (e) {
      d.log('background tasks copy', e);
      void vscode.window.showErrorMessage(hostTr(BG_TASK_STRINGS.copyFailed, (e as Error).message));
      return;
    }
    try {
      // The reason for a refused open was already shown; the stop text is on the clipboard either way.
      if (await openChecked(row)) { void vscode.window.showInformationMessage(hostTr(BG_TASK_STRINGS.stopCopied)); }
    } catch (e) {
      // The text is on the clipboard even though the session did not open, so the message says both.
      d.log('background tasks open', e);
      void vscode.window.showErrorMessage(hostTr(BG_TASK_STRINGS.stopCopiedNotOpened, (e as Error).message));
    }
  };

  /** Longest command line shown whole in the confirmation; a longer one is cut and says so, so the dialog stays readable. */
  const CMD_SHOWN = 1500;

  /**
   * Kill one shell task. Steps: find the row in the scan (never trust the page), read the process list NOW and find the
   * target again with the same rules that offered the button, ask in a modal naming everything that will happen, then
   * kill, re-check that it ended, and rescan. Every outcome shows a message: nothing happens silently.
   */
  const killTask = async (key: string) => {
    const row = feed.result()?.rows.find((r) => r.key === key);
    if (!row || row.kill?.state !== 'ready') { void vscode.window.showWarningMessage(hostTr(BG_TASK_STRINGS.killGone)); feed.scan(); return; }
    const q = queryOf(row);
    const snap = await takeSnapshot();
    if (!snap) { void vscode.window.showWarningMessage(hostTr(BG_TASK_STRINGS.killNoSnapshot)); return; }
    const f = findTarget(snap, q);
    // The processes changed since the scan (ended, restarted, or a second match appeared): refuse and refresh.
    if (f.info.state !== 'ready' || !f.root || f.root.pid !== row.killTarget?.pid || f.root.startMs !== row.killTarget?.startMs) {
      void vscode.window.showWarningMessage(hostTr(BG_TASK_STRINGS.killChanged, f.info.state)); feed.scan(); return;
    }
    const root = f.root;
    const cmd = root.cmd.length > CMD_SHOWN ? root.cmd.slice(0, CMD_SHOWN) + '…' : root.cmd;
    const others = f.matched.filter((p) => p.pid !== root.pid).map((p) => p.pid);
    // What is being killed, in numbers: read now (a progress notice shows meanwhile) so the dialog is current. A failed
    // reading is written into the dialog in words; it never blocks the kill and never shows made-up numbers.
    const usage = (await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: hostTr(BG_TASK_STRINGS.killUsageSampling, row.id) }, () => usageText(key, true))).join('\n');
    const usageBlock = hostTr(BG_TASK_STRINGS.killUsageHead) + '\n' + usage;
    const detail = others.length ? hostTr(BG_TASK_STRINGS.killConfirmDetail, root.name, root.pid, cmd, others.join(', '), usageBlock) : hostTr(BG_TASK_STRINGS.killConfirmDetailSingle, root.name, root.pid, cmd, usageBlock);
    if (!await confirmModal(hostTr(BG_TASK_STRINGS.killConfirmTitle, row.desc || row.id), detail, hostTr(BG_TASK_STRINGS.killButton))) { return; }
    const res = await killConfirmed(q, { pid: root.pid, startMs: root.startMs }, { run: runProgram, snapshot: () => takeSnapshot() });
    if (res.ok) { void vscode.window.showInformationMessage(hostTr(BG_TASK_STRINGS.killDone, row.id, root.name, root.pid)); }
    else if (res.reason === 'noSnapshot') { void vscode.window.showWarningMessage(hostTr(BG_TASK_STRINGS.killNoSnapshot)); }
    else if (res.reason === 'changed') { void vscode.window.showWarningMessage(hostTr(BG_TASK_STRINGS.killChanged, res.detail)); }
    // Caution, not failure of this extension: the command ran but the process is still there.
    else if (res.reason === 'stillRunning') { void vscode.window.showWarningMessage(hostTr(BG_TASK_STRINGS.killStillRunning, row.id, root.name)); }
    else { d.log('background tasks kill', new Error(res.reason)); void vscode.window.showErrorMessage(hostTr(BG_TASK_STRINGS.killFailed, row.id, res.detail)); }
    feed.scan(); // the task and the counts update from a fresh scan
  };

  /** Dismisses or restores, and tells the page how many so it can confirm and offer the way back. */
  const setDismissed = async (keys: string[], dismiss: boolean) => {
    try {
      await (dismiss ? feed.dismiss(keys) : feed.restore(keys));
      post({ type: dismiss ? 'dismissed' : 'restored', keys });
    } catch (e) {
      d.log('background tasks dismiss', e);
      void vscode.window.showErrorMessage(hostTr(BG_TASK_STRINGS.saveFailed, (e as Error).message));
      const r = feed.result();
      if (r) { post(r); } // redraws, which re-enables the button that was clicked
    }
  };

  /** One message from the tab. */
  const onMessage = async (m: { type?: string; id?: unknown; key?: unknown; keys?: unknown }) => {
    // The page asks once its listener is attached, so nothing posted earlier is lost.
    if (m?.type === 'ready') {
      post({ type: 'focus', focus, scope: scopeName() });
      const r = feed.result();
      if (r) { post({ ...r, scope: scopeName() }); }
      feed.scan();
    } else if (m?.type === 'refresh') { feed.scan(); }
    // The page left the filtered view; remembered so a reload of the page does not bring the filter back.
    else if (m?.type === 'showAll') { focus = null; }
    else if (m?.type === 'open' && isSessionId(m.id)) {
      // The row (its transcript path and project) comes from the scan; the page only names the task and session.
      const rows = feed.result()?.rows ?? [];
      const row = rows.find((r) => r.key === m.key) ?? rows.find((r) => r.session === m.id);
      try {
        if (row) { await openChecked(row); } else { void vscode.window.showWarningMessage(hostTr(BG_TASK_STRINGS.taskGone)); }
      } catch (e) { d.log('background tasks open', e); void vscode.window.showErrorMessage(vscode.l10n.t('Could not open the session: {0}', (e as Error).message)); }
      post({ type: 'opened', id: m.id }); // puts the button back, whether or not it worked
    } else if (m?.type === 'usage' && typeof m.key === 'string') {
      // On demand only: the page sends this when Details is expanded or Refresh usage is pressed.
      try { await sendUsage(m.key); }
      catch (e) { d.log('background tasks usage', e); post({ type: 'usageState', key: m.key, state: 'failed', message: (e as Error).message }); }
    } else if (m?.type === 'copyDetails' && typeof m.key === 'string') {
      await copyDetails(m.key);
      post({ type: 'detailsDone', key: m.key }); // puts the button back, whether or not it worked
    } else if (m?.type === 'stop' && typeof m.key === 'string') {
      await copyStop(m.key);
      post({ type: 'stopDone', key: m.key }); // puts the button back, whether or not it worked
    } else if (m?.type === 'kill' && typeof m.key === 'string') {
      try { await killTask(m.key); }
      catch (e) { d.log('background tasks kill', e); void vscode.window.showErrorMessage(hostTr(BG_TASK_STRINGS.killFailed, m.key, (e as Error).message)); }
      post({ type: 'killDone', key: m.key }); // puts the button back, whether or not anything was killed
    } else if ((m?.type === 'dismiss' || m?.type === 'restore') && Array.isArray(m.keys)) {
      const keys = m.keys.filter((k): k is string => typeof k === 'string');
      // Dismissing several at once asks first, like the bulk archive; one task is reversible with Undo and needs no dialog.
      if (m.type === 'dismiss' && keys.length > 1 && !await confirmModal(hostTr(BG_TASK_STRINGS.dismissBulkTitle, keys.length), hostTr(BG_TASK_STRINGS.dismissBulkDetail), hostTr(BG_TASK_STRINGS.dismiss))) {
        const r = feed.result();
        if (r) { post({ ...r, scope: scopeName() }); } // redraws, which re-enables the button that was clicked
        return;
      }
      await setDismissed(keys, m.type === 'dismiss');
    }
  };

  /** Opens or reveals the tab, limited to `next`. */
  const show = (next: Focus) => {
    focus = next;
    // An open tab is only moved to the front and told what to show.
    // A focus message also puts the tab back on the current project, so the count that was clicked matches the list.
    if (panel) { panel.reveal(); post({ type: 'focus', focus, scope: scopeName() }); feed.scan(); return; }
    const p = vscode.window.createWebviewPanel('saropaChats.backgroundTasks', hostTr(BG_TASK_STRINGS.title), vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [] });
    panel = p;
    p.webview.html = bgTasksHtml(hostTr);
    const subs = [
      p.webview.onDidReceiveMessage(onMessage),
      p.onDidChangeViewState(() => { if (p.visible) { feed.scan(); } }),
    ];
    p.onDidDispose(() => { subs.forEach((s) => s.dispose()); panel = undefined; });
  };

  /** True when the newest counts are old enough to take again. */
  const outdated = () => Date.now() - feed.at >= SIDEBAR_REFRESH_MS;
  // One timer for both views. Nothing is scanned while neither is on screen.
  const timer = setInterval(() => {
    if (panel?.visible || (d.sidebar.visible() && outdated())) { feed.scan(); }
  }, PANEL_REFRESH_MS);

  ctx.subscriptions.push(vscode.commands.registerCommand(BG_TASKS_CMD, () => show(null)),
    { dispose: () => { clearInterval(timer); panel?.dispose(); feed.dispose(); } });

  return {
    sidebarShown: () => { postCounts(); if (outdated()) { feed.scan(); } },
    showDead: (session) => show({ session }),
  };
}
