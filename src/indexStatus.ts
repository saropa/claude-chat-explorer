import * as vscode from 'vscode';

const MIN_GAP_MS = 250;

/** Left status bar item shown while chats are indexed; updates are throttled. */
export class IndexStatus implements vscode.Disposable {
  private readonly item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left);
  private last = 0;

  // The tooltip is translated at construction, not in a module constant, so l10n is ready when it is read.
  constructor() { this.item.tooltip = vscode.l10n.t('Saropa Chats is indexing your sessions. Search works on what is indexed so far.'); }

  update(done: number, total: number, subs = 0): void {
    const now = Date.now();
    if (now - this.last < MIN_GAP_MS) { return; }
    this.last = now;
    // Two whole strings (with and without subagent files); the spinner icon stays outside the translated text.
    this.item.text = '$(sync~spin) ' + (subs
      ? vscode.l10n.t('Indexing sessions {0}/{1} ({2} subagent files)', done, total, subs)
      : vscode.l10n.t('Indexing sessions {0}/{1}', done, total));
    this.item.show();
  }

  hide(): void { this.last = 0; this.item.hide(); }

  dispose(): void { this.item.dispose(); }
}
