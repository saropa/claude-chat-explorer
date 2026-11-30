/** VS Code wiring of the rating prompt (ratePrompt.ts holds the rules and the wording). */
import * as vscode from 'vscode';
import { createRatePrompt } from './ratePrompt';
import { AGENT_EXTENSION_ID } from './resume';

/**
 * Returns the handler to call with the chat id after each successful resume. It returns at once and never throws, so the resume's own result is
 * never delayed or changed by the toast.
 */
export function createRatePromptHook(ctx: vscode.ExtensionContext, log: (message: string) => void): (id: string) => void {
  const record = createRatePrompt({
    state: ctx.globalState,
    // openChat also reports success when only its URI fallback took the request, which VS Code accepts even with no agent
    // extension installed (it then offers to install it). Nothing was resumed in that case, so it must not count.
    canCount: () => vscode.extensions.getExtension(AGENT_EXTENSION_ID) !== undefined,
    // l10n.t treats a second argument as the placeholder values, so it is passed only when there are some.
    tr: (message, args) => (args ? vscode.l10n.t(message, args) : vscode.l10n.t(message)),
    show: (message, ...buttons) => vscode.window.showInformationMessage(message, ...buttons),
    open: (url) => vscode.env.openExternal(vscode.Uri.parse(url)),
    copy: (text) => vscode.env.clipboard.writeText(text),
    log,
  });
  // Fire and forget: the toast can stay unanswered indefinitely.
  return (id) => { void record(id); };
}
