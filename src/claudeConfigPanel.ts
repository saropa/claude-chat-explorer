/** Claude Config screen: a read-only editor tab showing ~/.claude and project configuration, with a Copy for AI button. */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { hostTr } from './l10nHost';
import { analyse, ConfigReport, Reader } from './claudeConfig';
import { configHtml } from './claudeConfigHtml';
import { configMarkdown } from './claudeConfigMd';
import { CONFIG_STRINGS } from './stringsPanels';

export const CONFIG_CMD = 'saropaChats.claudeConfig';

const fsReader: Reader = {
  read: (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return undefined; } },
  list: (p) => { try { return fs.readdirSync(p); } catch { return undefined; } },
  real: (p) => { try { return fs.realpathSync(p); } catch { return undefined; } },
};

export function registerClaudeConfig(ctx: vscode.ExtensionContext, log: (where: string, e: unknown) => void): void {
  let panel: vscode.WebviewPanel | undefined;
  let rep: ConfigReport; // the English report, which is what Copy for AI puts on the clipboard
  const refresh = (p: vscode.WebviewPanel) => {
    const home = path.join(os.homedir(), '.claude'), root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    rep = analyse(fsReader, home, root);
    // Analyzed a second time with the translator: the page is in the display language while the copied Markdown stays English.
    p.webview.html = configHtml(analyse(fsReader, home, root, hostTr), hostTr);
  };
  const show = () => {
    if (panel) { refresh(panel); panel.reveal(); return; }
    const p = vscode.window.createWebviewPanel('saropaChats.claudeConfig', hostTr(CONFIG_STRINGS.title), vscode.ViewColumn.Active, { enableScripts: true, localResourceRoots: [] });
    panel = p;
    refresh(p);
    const sub = p.webview.onDidReceiveMessage(async (m: { type?: string }) => {
      if (m?.type !== 'copy') { return; }
      try { await vscode.env.clipboard.writeText(configMarkdown(rep)); void vscode.window.showInformationMessage(vscode.l10n.t('Copied Claude config for AI')); }
      catch (e) { log('copy claude config', e); void vscode.window.showErrorMessage(vscode.l10n.t('Could not copy the Claude config: {0}', (e as Error).message)); }
    });
    p.onDidDispose(() => { sub.dispose(); panel = undefined; });
  };
  ctx.subscriptions.push(vscode.commands.registerCommand(CONFIG_CMD, show), { dispose: () => panel?.dispose() });
}
