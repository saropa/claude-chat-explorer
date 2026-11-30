/** Copy button of the expanded card: ask the worker for the chat's facts, gather the card's live sections, build the note and copy it. */
import * as vscode from 'vscode';
import { gatherLive, LiveDeps } from './handoverLive';
import { HandoverData, handoverText } from './handover';
import { isSessionId } from './sessionId';
import { hostTr } from './l10nHost';
import { knownMessage } from './pageStrings';

export interface HandoverDeps extends LiveDeps { roots: () => string[]; state: (id: string, s: 'busy' | 'done' | '') => void; }

export async function copyHandover(id: string, query: string, d: HandoverDeps): Promise<void> {
  if (!isSessionId(id)) { return; }
  d.state(id, 'busy');
  let ok = false;
  try {
    const live = gatherLive(id, d);
    const data: HandoverData | null = await d.request({ t: 'handover', chat: id, query });
    // No facts means the index has not reached this session; the click still gets a visible outcome.
    if (!data) { void vscode.window.showInformationMessage(vscode.l10n.t('This session is not indexed yet. Try again in a moment.')); return; }
    // The note itself stays English (clipboard text read by Claude); only the messages are translated.
    await vscode.env.clipboard.writeText(handoverText(data, d.roots(), Date.now(), await live));
    ok = true;
    void vscode.window.showInformationMessage(vscode.l10n.t('Copied hand-over note'));
  // Known worker errors are translated; other error text passes through unchanged.
  } catch (e) { d.log('hand-over note', e); void vscode.window.showErrorMessage(vscode.l10n.t('Could not copy the hand-over note: {0}', knownMessage((e as Error).message, hostTr))); }
  finally { d.state(id, ok ? 'done' : ''); }
}
