/** Archive, mark-as-read and import actions, shared by the panel messages, the row context menu and the commands. */
import * as vscode from 'vscode';
import { hostTr } from './l10nHost';
import { knownMessage } from './pageStrings';
import { isSessionId } from './sessionId';
import { readHidden, stateDbOf } from './stateDb';
import { Store } from './store';

export interface ActionHooks {
  changed: () => void; // archived set changed: refresh the panel
  rebuild: () => void; // unread set changed: recompute dots
}

export class ArchiveActions {
  constructor(private readonly store: Store, private readonly globalStorage: string, private readonly hooks: ActionHooks) {}

  async setArchived(id: string, on: boolean): Promise<void> {
    await this.store.setArchived(id, on);
    this.hooks.changed();
  }

  async setPinned(id: string, on: boolean): Promise<void> {
    await this.store.setPinned(id, on);
    this.hooks.changed();
  }

  /** Archive many chats at once and refresh the panel once; returns how many were newly archived. */
  async archiveMany(ids: string[]): Promise<number> {
    const { added } = await this.store.addArchived(ids);
    this.hooks.changed();
    return added;
  }

  /** Clear the unread flag of a chat (resumed, or Mark as Read). */
  async markRead(id: string): Promise<void> {
    if (!this.store.unread.has(id)) { return; }
    await this.store.clearUnread(id);
    this.hooks.rebuild();
  }

  /** Read Claude Code's archived list once and merge it into ours; says exactly what it did or why it did nothing. */
  async importArchived(): Promise<void> {
    const r = await readHidden(stateDbOf(this.globalStorage));
    // The reason is English text from stateDb (worker-safe); it is translated here, where it is shown.
    if (!r.ok) { void vscode.window.showInformationMessage(vscode.l10n.t('Saropa Chats: nothing imported. {0}', knownMessage(r.reason, hostTr))); return; }
    const { added, already } = await this.store.addArchived(r.ids);
    void vscode.window.showInformationMessage(vscode.l10n.t('Imported {0} archived sessions ({1} already archived)', added, already));
    this.hooks.changed();
  }
}

const idOf = (arg: unknown): string | undefined => {
  const id = (arg as { id?: unknown } | undefined)?.id;
  return isSessionId(id) ? id : undefined;
};

/** Commands behind the row context menu and the Command Palette. */
export function registerArchiveCommands(a: ArchiveActions): vscode.Disposable[] {
  const on = (cmd: string, fn: (id: string) => Promise<void>) =>
    vscode.commands.registerCommand(cmd, (arg?: unknown) => { const id = idOf(arg); return id ? fn(id) : undefined; });
  return [
    on('saropaChats.archive', (id) => a.setArchived(id, true)),
    on('saropaChats.unarchive', (id) => a.setArchived(id, false)),
    on('saropaChats.pin', (id) => a.setPinned(id, true)),
    on('saropaChats.unpin', (id) => a.setPinned(id, false)),
    on('saropaChats.markRead', (id) => a.markRead(id)),
    vscode.commands.registerCommand('saropaChats.importArchived', () => a.importArchived()),
  ];
}
