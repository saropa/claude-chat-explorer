/** Usage Summary command (quick pick, all projects) and the usage status bar item (count of this project's chats at 80% context or more, hidden at 0). */
import * as vscode from 'vscode';
import { CTX_WARN_PCT } from './group';
import { hostTr } from './l10nHost';
import { knownMessage } from './pageStrings';
import { nearlyFull, summarize, usd, Group } from './usageSummary';
import { UsageRow } from './usageRows';

export const SUMMARY_CMD = 'saropaChats.usageSummary';
export const BAR_CMD = 'saropaChats.usageBar.show';
export const BAR_SETTING = 'saropaChats.showUsageStatusBar';
const NEARLY_PCT = CTX_WARN_PCT; // the count matches the Nearly full filter and the ring's warning color
const DEBOUNCE_MS = 1000;
const when = (ms: number): string => new Date(ms).toLocaleDateString();

export interface UsageDeps {
  rows: () => Promise<UsageRow[]>;
  resume: (id: string) => Promise<void>;
  showNearly: () => Promise<void>; // open the sidebar with only the Nearly full status
  inProject: (dir: string) => boolean; // project membership of a row's transcript folder (projectScope.ts)
  archived: () => Set<string>; // archived ids: the list the click opens keeps them apart, so they are not counted
  onIndex: (fn: () => void) => void;
  log: (where: string, e: unknown) => void;
}

type Item = vscode.QuickPickItem & { id?: string };
/** Session count line of a group: whole singular and plural strings so each language can inflect them. */
const sessionCount = (n: number): string => (n === 1 ? vscode.l10n.t('{0} session', n) : vscode.l10n.t('{0} sessions', n));
/** One titled block of the pick (separator plus its groups); an empty block adds nothing, not even the separator. */
const section = (label: string, gs: Group[]): Item[] => (gs.length
  ? [{ label, kind: vscode.QuickPickItemKind.Separator }, ...gs.map((g) => ({ label: g.label, description: usd(g.usd), detail: sessionCount(g.chats) }))]
  : []);

/** The Usage Summary quick pick; picking one of the priciest sessions resumes it. */
async function showSummary(d: UsageDeps): Promise<void> {
  // hostTr translates the group labels the pure summary builds.
  const s = summarize(await d.rows(), Date.now(), hostTr);
  // No cost at all: a message instead of an empty pick.
  if (!s.total) { void vscode.window.showInformationMessage(vscode.l10n.t('No session cost has been indexed yet.')); return; }
  const top: Item[] = s.top.length ? [{ label: vscode.l10n.t('Priciest sessions (click to resume)'), kind: vscode.QuickPickItemKind.Separator },
    ...s.top.map((r) => ({ label: r.title, description: usd(r.usd), detail: vscode.l10n.t('{0} - last active {1}', r.project, when(r.last)), id: r.id }))] : [];
  const items: Item[] = [...section(vscode.l10n.t('Per day'), s.days), ...section(vscode.l10n.t('Per week'), s.weeks), ...section(vscode.l10n.t('Per project'), s.projects), ...section(vscode.l10n.t('Per model (costliest model of each session)'), s.models), ...top];
  const pick = await vscode.window.showQuickPick(items, { title: vscode.l10n.t('Usage Summary: {0} in all indexed sessions', usd(s.total)), placeHolder: vscode.l10n.t('A session is counted on the day it was last active'), matchOnDescription: true, matchOnDetail: true });
  if (pick?.id) { await d.resume(pick.id); }
}

class UsageBar implements vscode.Disposable {
  private readonly item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 89);
  private timer?: NodeJS.Timeout;
  private readonly sub: vscode.Disposable;

  constructor(private readonly d: UsageDeps) {
    this.item.command = BAR_CMD;
    this.sub = vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration(BAR_SETTING)) { this.schedule(); } });
    this.schedule();
  }

  schedule(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.refresh(); }, DEBOUNCE_MS);
  }

  private async refresh(): Promise<void> {
    if (!vscode.workspace.getConfiguration().get<boolean>(BAR_SETTING, true)) { this.item.hide(); return; }
    try {
      const rows = await this.d.rows(), archived = this.d.archived();
      // Same set as the list the click opens: this project's chats that are not archived.
      const n = nearlyFull(rows, NEARLY_PCT, (r) => this.d.inProject(r.dir) && !archived.has(r.id));
      if (!n) { this.item.hide(); return; }
      // The icon stays outside the translated text so a translation cannot break the codicon syntax.
      this.item.text = '$(warning) ' + (n === 1 ? vscode.l10n.t('{0} session near full', n) : vscode.l10n.t('{0} sessions near full', n));
      this.item.tooltip = n === 1
        ? vscode.l10n.t('{0} session in this project is {1}% full or more. Click to list them in the panel.', n, NEARLY_PCT)
        : vscode.l10n.t('{0} sessions in this project are {1}% full or more. Click to list them in the panel.', n, NEARLY_PCT);
      this.item.show();
    } catch (e) { this.item.hide(); this.d.log('usage status bar', e); }
  }

  dispose(): void { clearTimeout(this.timer); this.sub.dispose(); this.item.dispose(); }
}

export function registerUsage(ctx: vscode.ExtensionContext, d: UsageDeps): void {
  const bar = new UsageBar(d);
  d.onIndex(() => bar.schedule());
  // Adding or removing a workspace folder changes which chats count.
  const folders = vscode.workspace.onDidChangeWorkspaceFolders?.(() => bar.schedule());
  if (folders) { ctx.subscriptions.push(folders); }
  ctx.subscriptions.push(bar,
    vscode.commands.registerCommand(SUMMARY_CMD, () => showSummary(d).catch((e) => { d.log('usage summary', e); void vscode.window.showErrorMessage(vscode.l10n.t('Usage summary failed: {0}', knownMessage(e instanceof Error ? e.message : String(e), hostTr))); })),
    vscode.commands.registerCommand(BAR_CMD, () => d.showNearly()));
}
