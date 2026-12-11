/** The "Open Activity in Browser" command: wires the local Activity server to VS Code and opens its page in the external browser. */
import * as vscode from 'vscode';
import * as path from 'path';
import { ActivityServer } from './activityServer';
import { AllChatsTracker } from './activityAll';
import { fadeMsOf, refreshMsOf } from './activityFeed';
import { BgTracker } from './bgAgents';
import { ColorBook } from './chatColors';
import { hostTr } from './l10nHost';

const TITLE_FALLBACK = 'Saropa Chats'; // shown when the window has no workspace name

/** What the command needs from the extension. */
export interface BrowserDeps {
  /** Shared with the side pane so a chat has one colour in both views. */
  book: ColorBook;
  files: BgTracker;
  // Function-typed properties, not methods: they are handed to the server detached from this object, so none may rely on `this`.
  currentId: () => string;
  liveIds: () => string[];
  titleOf: (id: string) => string;
  /** Reveals a chat's session in VS Code. */
  focusChat: (id: string) => Promise<void>;
  log: (msg: string) => void;
}

/** Title of the active project: the workspace name, else the first folder's name, else the extension name. */
export function projectTitle(): string {
  const folder = vscode.workspace.workspaceFolders?.[0];
  return vscode.workspace.name || (folder ? path.basename(folder.uri.fsPath) : '') || TITLE_FALLBACK;
}

/** Registers the command; the server is created on first use and closed with the extension. */
export function registerActivityBrowser(ctx: vscode.ExtensionContext, deps: BrowserDeps): void {
  const cfg = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('saropaChats');
  // The browser view has its own tracker (its own read positions) over the shared locator and colour book.
  const server = new ActivityServer({
    projectTitle, currentId: deps.currentId, liveIds: deps.liveIds, titleOf: deps.titleOf, focusChat: deps.focusChat, log: deps.log,
    tracker: new AllChatsTracker(deps.files, deps.book, hostTr), // hostTr: live captions in the display language
    tr: hostTr, // the browser page is outside VS Code, so it is translated while the host builds it
    refreshMs: () => refreshMsOf(cfg().get('activity.refreshMs')), fadeMs: () => fadeMsOf(cfg().get('activity.fadeMs')),
    lang: vscode.env.language, // the page's lang attribute follows the language its text is translated into
    // Literal l10n.t calls here, because this file imports vscode; the server only passes the results into the page.
    texts: {
      subtitle: vscode.l10n.t('Activity of the live chats in this project'), lost: vscode.l10n.t('Connection lost. Reconnecting...'), unknownChat: vscode.l10n.t('Chat'),
      focusSent: vscode.l10n.t('Opening the chat in VS Code...'), focusDone: vscode.l10n.t('Chat opened in VS Code.'), focusFailed: vscode.l10n.t('Could not open the chat in VS Code.'),
    },
  });
  ctx.subscriptions.push(server, vscode.commands.registerCommand('saropaChats.activityBrowser', async () => {
    let url: string;
    try { url = await server.start(); } catch (e) {
      // No silent failure: the user asked for a browser and gets a visible reason.
      deps.log('activity browser: server did not start: ' + String(e));
      void vscode.window.showErrorMessage(vscode.l10n.t('Could not start the local Activity server: {0}', String(e)));
      return;
    }
    try {
      // asExternalUri maps the port when VS Code runs remotely (SSH, WSL, containers); locally it returns the same address.
      const target = await vscode.env.asExternalUri(vscode.Uri.parse(url));
      // The browser sends the forwarded address as Host; the server refuses any Host it was not told about (remote windows would otherwise get 404).
      server.allowHost(target.authority);
      if (await vscode.env.openExternal(target)) { return; }
      deps.log('activity browser: openExternal returned false for ' + target.toString());
    } catch (e) { deps.log('activity browser: could not open the browser: ' + String(e)); }
    // The browser did not open: the address is shown so it can be pasted into one by hand.
    // The translated button label is held in a variable and compared with itself, so translation cannot break the match.
    const copy = vscode.l10n.t('Copy address');
    const pick = await vscode.window.showInformationMessage(vscode.l10n.t('Could not open the browser. Activity address: {0}', url), copy);
    if (pick === copy) { await vscode.env.clipboard.writeText(url); }
  }));
}
