/**
 * Host side of background tasks: the Background Tasks editor tab, the counts shown in the sidebar, their refresh timer
 * and the actions of the tab (open the session, copy a stop instruction, dismiss, restore). Nothing here stops a task.
 */
import * as path from 'path';
import * as vscode from 'vscode';
import { Worker } from 'worker_threads';
import { BgTaskFeed, deadCounts, FeedMessage, ScanWorker } from './bgTaskFeed';
import { bgTasksHtml } from './bgTaskHtml';
import { projectsRoot } from './files';
import { hostTr } from './l10nHost';
import { sessionsDir } from './liveState';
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
  const feed = new BgTaskFeed(d.spawn ?? spawn, {
    get: () => ctx.globalState.get<string[]>(DISMISSED_KEY, []),
    set: (keys) => ctx.globalState.update(DISMISSED_KEY, keys),
  }, d.log);

  const post = (m: object) => { panel?.webview.postMessage(m).then(undefined, (e) => d.log('background tasks post', e)); };

  /** Sends the sidebar its counts; before the first result there is nothing to say, so its button stays hidden. */
  const postCounts = () => {
    const r = feed.result();
    if (r) { d.sidebar.post({ type: DEAD_MSG.counts, ...deadCounts(r.rows) }); }
  };

  // The tab gets everything; the sidebar only cares when there are new counts.
  feed.listen((m: FeedMessage) => { post(m); if (m.type === 'result') { postCounts(); } });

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
      await d.open(row.session);
      void vscode.window.showInformationMessage(hostTr(BG_TASK_STRINGS.stopCopied));
    } catch (e) {
      // The text is on the clipboard even though the session did not open, so the message says both.
      d.log('background tasks open', e);
      void vscode.window.showErrorMessage(hostTr(BG_TASK_STRINGS.stopCopiedNotOpened, (e as Error).message));
    }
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
      post({ type: 'focus', focus });
      const r = feed.result();
      if (r) { post(r); }
      feed.scan();
    } else if (m?.type === 'refresh') { feed.scan(); }
    // The page left the filtered view; remembered so a reload of the page does not bring the filter back.
    else if (m?.type === 'showAll') { focus = null; }
    else if (m?.type === 'open' && isSessionId(m.id)) {
      try { await d.open(m.id); }
      catch (e) { d.log('background tasks open', e); void vscode.window.showErrorMessage(vscode.l10n.t('Could not open the session: {0}', (e as Error).message)); }
      post({ type: 'opened', id: m.id }); // puts the button back, whether or not it worked
    } else if (m?.type === 'stop' && typeof m.key === 'string') {
      await copyStop(m.key);
      post({ type: 'stopDone', key: m.key }); // puts the button back, whether or not it worked
    } else if ((m?.type === 'dismiss' || m?.type === 'restore') && Array.isArray(m.keys)) {
      await setDismissed(m.keys.filter((k): k is string => typeof k === 'string'), m.type === 'dismiss');
    }
  };

  /** Opens or reveals the tab, limited to `next`. */
  const show = (next: Focus) => {
    focus = next;
    // An open tab is only moved to the front and told what to show.
    if (panel) { panel.reveal(); post({ type: 'focus', focus }); feed.scan(); return; }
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
