import * as vscode from 'vscode';
import { SORT_LIST, TIPS } from './headerData';
import { STATUS_KEYS, statusLabels, statusTips } from './status';
import { hostTr } from './l10nHost';
import { localize } from './l10nTable';
import { SIDEBAR_STRINGS } from './stringsSidebar';

/** Host side of the view title-bar buttons (Search tips, Sort, Status filter): each opens a quick pick and posts the choice to the sidebar webview. */
export interface HeaderHost {
  reveal(): Thenable<unknown>;
  post(m: unknown): void;
  sort(): string;
  statuses(): string[];
  setStatuses(checked: string[]): void;
}

export const TIPS_CMD = 'saropaChats.searchTips';
export const SORT_CMD = 'saropaChats.sortResults';
export const STATUS_CMD = 'saropaChats.filterStatus';

export function registerHeaderCommands(ctx: vscode.ExtensionContext, h: HeaderHost): void {
  ctx.subscriptions.push(
    vscode.commands.registerCommand(TIPS_CMD, async () => {
      await h.reveal();
      const items: (vscode.QuickPickItem & { query?: string })[] = [];
      for (const [group, rows] of TIPS) {
        // group and what are entries of HEADER_STRINGS; the example is search syntax and is never translated.
        items.push({ label: hostTr(group), kind: vscode.QuickPickItemKind.Separator });
        for (const [what, ex] of rows) { items.push({ label: ex, description: hostTr(what), query: ex }); }
      }
      const pick = await vscode.window.showQuickPick(items, { title: vscode.l10n.t('Search tips'), placeHolder: vscode.l10n.t('Pick an example to try it. Put a value in quotes to include spaces.'), matchOnDescription: true });
      if (pick?.query !== undefined) { h.post({ type: 'setQuery', query: pick.query }); }
    }),
    vscode.commands.registerCommand(SORT_CMD, async () => {
      await h.reveal();
      const cur = h.sort();
      const items = SORT_LIST.map(([key, label]) => ({ label: hostTr(label), description: key === cur ? vscode.l10n.t('current') : '', picked: key === cur, key }));
      // An unknown saved sort reads as the first choice (Score), which is what the list then uses.
      const now = (items.find((i) => i.key === cur) ?? items[0]).label;
      const pick = await vscode.window.showQuickPick(items, { title: vscode.l10n.t('Sort results'), placeHolder: vscode.l10n.t('Sort results by (now: {0})', now) });
      if (pick) { h.post({ type: 'setSort', sort: pick.key }); }
    }),
    vscode.commands.registerCommand(STATUS_CMD, async () => {
      await h.reveal();
      const on = new Set(h.statuses());
      // The same names and tooltips as the sidebar filter menu, translated on the host.
      const t = localize(SIDEBAR_STRINGS, hostTr), labels = statusLabels(t), tips = statusTips(t);
      const items = STATUS_KEYS.map((k) => ({ label: labels[k], detail: tips[k], picked: on.has(k), key: k }));
      const off = STATUS_KEYS.length - on.size;
      const picks = await vscode.window.showQuickPick(items, { title: vscode.l10n.t('Filter by status'), canPickMany: true, placeHolder: off ? vscode.l10n.t('Show sessions that are ({0} of {1} turned off)', off, STATUS_KEYS.length) : vscode.l10n.t('Show sessions that are') });
      if (!picks) { return; }
      const checked = picks.map((p) => p.key);
      h.setStatuses(checked);
      h.post({ type: 'setStatuses', checked });
    }),
  );
}
