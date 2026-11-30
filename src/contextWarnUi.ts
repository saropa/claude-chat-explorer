/** Wires context warnings to VS Code: the setting, saved state, the toast and the worker lookup. */
import * as vscode from 'vscode';
import { ContextWarner, warnText, WarnState } from './contextWarn';
import { hostTr } from './l10nHost';

const STATE_KEY = 'saropaChats.contextWarned';

export interface WarnHost {
  request: (m: { [k: string]: any }, bg?: boolean) => Promise<any>;
  open: (id: string) => Promise<void>;
  copyNote: (id: string) => Promise<void>;
  log: (msg: string) => void;
}

/** The warner for this window: one non-modal toast per threshold crossing of a live session. */
export function createWarner(ctx: vscode.ExtensionContext, h: WarnHost): ContextWarner {
  return new ContextWarner({
    enabled: () => vscode.workspace.getConfiguration('saropaChats').get<boolean>('contextWarnings', true),
    now: () => Date.now(),
    info: async (ids) => (await h.request({ t: 'ctx', ids }, true)) ?? {},
    load: () => structuredClone(ctx.globalState.get<WarnState>(STATE_KEY) ?? {}),
    save: (s) => { void ctx.globalState.update(STATE_KEY, s); },
    log: h.log,
    show: (w) => {
      // Translated here, not in module constants; the same values are shown and compared, so a translation still matches.
      const open = vscode.l10n.t('Open session'), copy = vscode.l10n.t('Copy hand-over note'), dismiss = vscode.l10n.t('Dismiss');
      const buttons = w.level >= 90 ? [open, copy, dismiss] : [open, dismiss]; // the hand-over note is offered at 90 percent, when a new chat is near
      void vscode.window.showInformationMessage(warnText(w.title, w.level, hostTr), ...buttons)
        .then((c) => (c === open ? h.open(w.id) : c === copy ? h.copyNote(w.id) : undefined), (e) => h.log('context toast: ' + String(e)));
    },
  });
}
