/** Asks for a store rating, once ever, after the 2nd successful resume. */
import * as vscode from 'vscode';

// The only two values stored. globalState, so the prompt is once per installation rather than once per workspace.
const SHOWN_KEY = 'saropaChats.rate.shown';
const COUNT_KEY = 'saropaChats.rate.resumes';
// The first resume is a trial; asking waits until the feature has been used again.
const PROMPT_AT = 2;

/** Call after each successful resume. Never rejects: a broken prompt is logged and must not affect the resume that triggered it. */
export async function noteResume(ctx: vscode.ExtensionContext, log: (message: string) => void): Promise<void> {
  try {
    const state = ctx.globalState;
    if (state.get<boolean>(SHOWN_KEY)) { return; }
    const count = state.get<number>(COUNT_KEY, 0) + 1;
    if (count < PROMPT_AT) {
      await state.update(COUNT_KEY, count);
      return;
    }
    // Saved before the message: it can stay unanswered or the window can close, and neither may lead to a second one.
    await state.update(SHOWN_KEY, true);

    // The manifest is the single source of the name and both addresses; VS Code supplies displayName already localized.
    const { displayName, publisher, name } = ctx.extension.packageJSON;
    // The labels are kept because the answer comes back as the label text.
    const marketplace = vscode.l10n.t('Rate on Marketplace');
    const openVsx = vscode.l10n.t('Rate on Open VSX');
    const choice = await vscode.window.showInformationMessage(
      vscode.l10n.t('Finding {name} helpful? A quick rating or review helps other developers find it, and it really motivates the people building it. Every one counts!', { name: displayName }),
      marketplace, openVsx);
    // Closed without choosing a store: nothing to open.
    if (choice !== marketplace && choice !== openVsx) { return; }

    const url = choice === marketplace
      ? `https://marketplace.visualstudio.com/items?itemName=${publisher}.${name}&ssr=false#review-details`
      : `https://open-vsx.org/extension/${publisher}/${name}/reviews`;
    // false means VS Code did not open it; the log then holds the address.
    if (!await vscode.env.openExternal(vscode.Uri.parse(url))) { log('rating prompt: the browser did not open ' + url); }
  } catch (e) {
    log('rating prompt failed: ' + String(e));
  }
}
