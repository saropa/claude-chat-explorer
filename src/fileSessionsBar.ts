/** Right-aligned status bar count of the chats that touched the active file. */
import * as vscode from 'vscode';
import { FileSessionsService } from './fileSessionsService';

export const SHOW_CMD = 'saropaChats.fileSessions.show';
export const SETTING = 'saropaChats.showFileSessionsStatusBar';
const DEBOUNCE_MS = 500;

export class FileSessionsBar implements vscode.Disposable {
  private readonly item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 90);
  private timer?: NodeJS.Timeout;
  private readonly subs: vscode.Disposable[];

  constructor(private readonly svc: FileSessionsService, private readonly onError: (where: string, e: unknown) => void) {
    this.item.command = SHOW_CMD;
    this.subs = [vscode.window.onDidChangeActiveTextEditor(() => this.schedule()),
      vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration(SETTING)) { this.schedule(); } })];
    this.schedule();
  }

  /** Refresh after 500 ms of quiet; each call restarts the wait. */
  schedule(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.refresh(); }, DEBOUNCE_MS);
  }

  private enabled(): boolean { return vscode.workspace.getConfiguration().get<boolean>(SETTING, true); }

  private async refresh(): Promise<void> {
    const doc = vscode.window.activeTextEditor?.document;
    if (!doc || doc.uri.scheme !== 'file' || !this.enabled()) { this.item.hide(); return; }
    try {
      const reply = await this.svc.get(doc.uri.fsPath);
      if (vscode.window.activeTextEditor?.document !== doc) { return; } // the editor changed while waiting
      if (reply.indexing || reply.total < 1) { this.item.hide(); return; }
      this.item.text = `$(comment-discussion) ${reply.total}`;
      // Whole singular and plural sentences, so the translation can inflect every word around the count.
      this.item.tooltip = reply.total === 1
        ? vscode.l10n.t('{0} session touched this file ({1} edited it). Click to search for them in the panel.', reply.total, reply.edited)
        : vscode.l10n.t('{0} sessions touched this file ({1} edited it). Click to search for them in the panel.', reply.total, reply.edited);
      this.item.show();
    } catch (e) { this.item.hide(); this.onError('file sessions status bar', e); }
  }

  dispose(): void { clearTimeout(this.timer); this.subs.forEach((d) => d.dispose()); this.item.dispose(); }
}
