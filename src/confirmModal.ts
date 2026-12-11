/**
 * The one modal confirmation of the extension: a warning-styled dialog with a count or name in the title, a plain detail
 * text saying what will happen, and one confirm button (Cancel is built in). Used by the bulk archive actions and by the
 * background task Kill and bulk Dismiss, so every destructive or bulk action asks the same way.
 */
import * as vscode from 'vscode';

/**
 * True only when the confirm button was pressed; Cancel, Escape and closing the dialog all mean no.
 * `label` is the already translated button text: the returned label is compared with it, so the check holds in every
 * display language (a translated button never equals the English word).
 */
export async function confirmModal(message: string, detail: string, label: string): Promise<boolean> {
  const pick = await vscode.window.showWarningMessage(message, { modal: true, detail }, label);
  return pick === label;
}
