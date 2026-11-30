/** Options screen: an editor tab that edits every saropaChats.* setting, built from the manifest schema. */
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { hostTr } from './l10nHost';
import { OPT_PREFIX, OptEntry, parseSchema, resolveLeftoverNls, validateValue } from './optionsForm';
import { optionsHtml } from './optionsHtml';
import { isUnregisteredError } from './staleConfig';
import { promptReload } from './staleConfigUi';
import { OPTIONS_STRINGS } from './stringsPanels';

export const OPTIONS_CMD = 'saropaChats.options';

export function registerOptions(ctx: vscode.ExtensionContext, log: (where: string, e: unknown) => void): void {
  let panel: vscode.WebviewPanel | undefined;
  // Reads an NLS file shipped beside the manifest; only reached when a %key% was left unresolved.
  const nlsFile = (file: string): unknown => JSON.parse(fs.readFileSync(path.join(ctx.extensionPath, file), 'utf8'));
  const entries = (): OptEntry[] => parseSchema(resolveLeftoverNls((ctx.extension?.packageJSON ?? vscode.extensions.getExtension('saropa.claude-chat-explorer')?.packageJSON)?.contributes?.configuration?.properties, nlsFile, vscode.env.language), hostTr); // hostTr: derived group and setting names
  const state = (list: OptEntry[], errs: Record<string, string> = {}, reset = false) => {
    const cfg = vscode.workspace.getConfiguration(), out: Record<string, object> = {};
    for (const e of list) { out[e.key] = { value: cfg.get(e.key) ?? e.def ?? '', isDefault: cfg.inspect(e.key)?.globalValue === undefined, error: errs[e.key], reset }; }
    return out;
  };
  const push = (list: OptEntry[], errs?: Record<string, string>, reset = false) => { void panel?.webview.postMessage({ type: 'values', values: state(list, errs, reset) }); };

  const onMessage = async (m: { type?: string; key?: unknown; value?: unknown }) => {
    const list = entries();
    if (m?.type === 'openSettings') { await vscode.commands.executeCommand('workbench.action.openSettings', OPT_PREFIX.slice(0, -1)); return; }
    if (m?.type === 'ready') { push(list); return; }
    if (m?.type !== 'set' && m?.type !== 'reset') { return; }
    const e = list.find((x) => x.key === m.key);
    const chk = validateValue(e, m.type === 'reset' ? undefined : m.value, hostTr); // hostTr: the error is shown in the page
    if (!chk.ok) { push(list, { [String(m.key)]: chk.error }, true); return; }
    try {
      // The webSessions consent listener (src/webSessions.ts) reacts to this write, so enabling still shows its warning and a decline turns it back off.
      await vscode.workspace.getConfiguration().update(e!.key, chk.value, vscode.ConfigurationTarget.Global);
    } catch (err) { log('options write', err); if (isUnregisteredError(err)) { promptReload(); } // only a stale registry's rejection gets the reload prompt; other errors keep just the inline message
      push(list, { [e!.key]: vscode.l10n.t('Could not save this setting.') }, true); return; }
    push(list, undefined, m.type === 'reset');
  };

  const show = () => {
    if (panel) { panel.reveal(); return; }
    const list = entries();
    const p = vscode.window.createWebviewPanel('saropaChats.options', hostTr(OPTIONS_STRINGS.title), vscode.ViewColumn.Active, { enableScripts: true, localResourceRoots: [] });
    panel = p;
    const cfg = vscode.workspace.getConfiguration(), vals: Record<string, unknown> = {};
    for (const e of list) { vals[e.key] = cfg.get(e.key); }
    p.webview.html = optionsHtml(list, vals, hostTr); // hostTr: page text in the display language
    const subs = [
      p.webview.onDidReceiveMessage((m) => { onMessage(m).catch((e) => log('options', e)); }),
      vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration(OPT_PREFIX.slice(0, -1))) { push(list); } }),
    ];
    p.onDidDispose(() => { subs.forEach((s) => s.dispose()); panel = undefined; });
  };
  ctx.subscriptions.push(vscode.commands.registerCommand(OPTIONS_CMD, show), { dispose: () => panel?.dispose() });
}
