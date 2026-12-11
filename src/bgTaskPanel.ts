/** Host side of the Background Tasks page: one editor tab, the scan worker behind it, and the jump to a session. */
import * as path from 'path';
import * as vscode from 'vscode';
import { Worker } from 'worker_threads';
import { bgTasksHtml } from './bgTaskHtml';
import { projectsRoot } from './files';
import { hostTr } from './l10nHost';
import { sessionsDir } from './liveState';
import { isSessionId } from './sessionId';
import { BG_TASK_STRINGS } from './stringsBgTasks';

export const BG_TASKS_CMD = 'saropaChats.backgroundTasks';
const REFRESH_MS = 30000; // while the tab is visible; a scan after the first one only reads new bytes
const CACHE_FILE = 'bgTasksCache.json';

export interface BgTaskDeps { open: (id: string) => Promise<void>; log: (where: string, e: unknown) => void; }

export function registerBgTasks(ctx: vscode.ExtensionContext, d: BgTaskDeps): void {
  let panel: vscode.WebviewPanel | undefined;
  let worker: Worker | undefined;
  let timer: NodeJS.Timeout | undefined;
  let last: object | undefined; // the newest result, replayed when the page reloads

  const post = (m: object) => { panel?.webview.postMessage(m).then(undefined, (e) => d.log('background tasks post', e)); };

  /** A dead worker is dropped so the next refresh starts a new one, and the page says what happened. */
  const fail = (message: string) => { worker = undefined; post({ type: 'failed', message }); };

  const scan = () => {
    try {
      if (!worker) {
        const cache = ctx.globalStorageUri ? path.join(ctx.globalStorageUri.fsPath, CACHE_FILE) : undefined;
        const w = new Worker(path.join(__dirname, 'bgTaskWorker.js'), { workerData: { root: projectsRoot(), sessions: sessionsDir(), cache } });
        w.on('message', (m: { type: string }) => { if (m.type === 'result') { last = m; } post(m); });
        w.on('error', (e: Error) => { d.log('background tasks scan', e); if (worker === w) { fail(e.message); } });
        w.on('exit', () => { if (worker === w) { worker = undefined; } });
        worker = w;
      }
      worker.postMessage({ type: 'scan' });
    } catch (e) { d.log('background tasks scan', e); fail((e as Error).message); }
  };

  /** Tab closed: the worker and its memory go with it; the cache file keeps the next opening quick. */
  const close = () => {
    clearInterval(timer);
    timer = undefined;
    const w = worker;
    worker = undefined;
    void w?.terminate();
    panel = undefined;
    last = undefined;
  };

  const show = () => {
    if (panel) { panel.reveal(); scan(); return; }
    const p = vscode.window.createWebviewPanel('saropaChats.backgroundTasks', hostTr(BG_TASK_STRINGS.title), vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [] });
    panel = p;
    p.webview.html = bgTasksHtml(hostTr);
    const subs = [
      p.webview.onDidReceiveMessage(async (m: { type?: string; id?: unknown }) => {
        // The page asks once its listener is attached, so nothing posted earlier is lost.
        if (m?.type === 'ready') { if (last) { post(last); } scan(); }
        else if (m?.type === 'refresh') { scan(); }
        else if (m?.type === 'open' && isSessionId(m.id)) {
          try { await d.open(m.id); }
          catch (e) { d.log('background tasks open', e); void vscode.window.showErrorMessage(vscode.l10n.t('Could not open the session: {0}', (e as Error).message)); }
          post({ type: 'opened', id: m.id }); // puts the button back, whether or not it worked
        }
      }),
      p.onDidChangeViewState(() => { if (p.visible) { scan(); } }),
    ];
    // A hidden tab is not refreshed: nobody sees it.
    timer = setInterval(() => { if (p.visible) { scan(); } }, REFRESH_MS);
    p.onDidDispose(() => { subs.forEach((s) => s.dispose()); close(); });
  };

  ctx.subscriptions.push(vscode.commands.registerCommand(BG_TASKS_CMD, show), { dispose: () => { panel?.dispose(); close(); } });
}
