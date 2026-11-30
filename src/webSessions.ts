/** Opt-in Web (cloud) sessions tab: settings, one-time consent, and the panel messages. Does nothing, and makes no network, keychain or credential read, unless the setting is on. */
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { hostTr } from './l10nHost';
import { knownMessage } from './pageStrings';
import { fetchTranscript, listSessions, readToken, WebDeps, WebSession, webMarkdown, webTabTitle } from './webApi';
import { isSessionId } from './sessionId';

const SECTION = 'saropaChats', KEY = 'webSessions.enabled', ACK = 'webSessions.consent';
const SCHEME = 'saropa-web-session';

export const webEnabled = (): boolean => vscode.workspace.getConfiguration(SECTION).get(KEY) === true;

const home = (...p: string[]) => path.join(os.homedir(), ...p);
export const realDeps = (): WebDeps => ({
  platform: process.platform, now: Date.now,
  keychain: (service) => new Promise((res, rej) => execFile('security', ['find-generic-password', '-s', service, '-w'], { timeout: 5000 }, (e, out) => (e ? rej(new Error('keychain')) : res(String(out))))),
  readFile: (n) => fs.promises.readFile(n === 'credentials' ? home('.claude', '.credentials.json') : home('.claude.json'), 'utf8'),
  fetch: async (url, headers, ms) => {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
    try { const r = await fetch(url, { headers, signal: ac.signal }); return { status: r.status, json: await r.json().catch(() => undefined) }; } finally { clearTimeout(t); }
  },
});

export class WebSessions {
  private list = new Map<string, WebSession>();
  private docs = new Map<string, string>();
  private seq = 0;

  constructor(private readonly ctx: vscode.ExtensionContext, private readonly post: (m: object) => void, private readonly log: (where: string, e: unknown) => void, private readonly deps: () => WebDeps = realDeps) {
    ctx.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider(SCHEME, { provideTextDocumentContent: (u) => this.docs.get(u.toString()) ?? vscode.l10n.t('This web session is no longer available.') }),
      vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration(`${SECTION}.${KEY}`)) { void this.changed(); } }));
  }

  /** Tell the panel whether the Web tab exists. */
  announce(): void { this.post({ type: 'webEnabled', on: webEnabled() }); }

  /** The one-time warning; true once confirmed (remembered). Declining turns the setting back off. */
  private async consent(): Promise<boolean> {
    if (this.ctx.globalState.get<boolean>(ACK) === true) { return true; }
    // The translated button label is stored, so the answer is compared to exactly what was shown.
    const enable = vscode.l10n.t('Enable Web sessions');
    const warning = vscode.l10n.t("Web sessions use an unofficial, undocumented Anthropic API with your Claude login token (read-only; it is never stored or logged). It may break or change without notice, and may be subject to Anthropic's terms. Continue?");
    const ok = (await vscode.window.showWarningMessage(warning, { modal: true }, enable)) === enable;
    if (ok) { await this.ctx.globalState.update(ACK, true); } else { await vscode.workspace.getConfiguration(SECTION).update(KEY, false, vscode.ConfigurationTarget.Global); }
    return ok;
  }

  private async changed(): Promise<void> {
    if (webEnabled()) { await this.consent(); } else { this.list.clear(); this.docs.clear(); }
    this.announce();
  }

  /** The panel asked for the list: nothing happens unless enabled and confirmed. */
  async load(): Promise<void> {
    if (!webEnabled() || !(await this.consent())) { this.post({ type: 'webList', notice: vscode.l10n.t('Web sessions are off. Turn on {0} to use them.', `${SECTION}.${KEY}`), rows: [] }); return; }
    try {
      const d = this.deps(), t = await readToken(d);
      // The token reason is English from webApi (pure); it is translated before it reaches the page.
      if (!t.ok) { this.post({ type: 'webList', notice: knownMessage(t.msg, hostTr), rows: [] }); return; }
      const rows = await listSessions(d, t);
      this.list = new Map(rows.map((r) => [r.id, r]));
      this.post({ type: 'webList', rows });
    } catch (e) { this.fail(e); }
  }

  /** Fetch one transcript on demand and show it as a read-only Markdown document. */
  async open(id: unknown): Promise<void> {
    const s = isSessionId(id) ? this.list.get(id) : undefined;
    if (!s || !webEnabled() || !(await this.consent())) { return; }
    try {
      const d = this.deps(), t = await readToken(d);
      // Same translation of the token reason as in load(); the rows already listed stay visible.
      if (!t.ok) { this.post({ type: 'webList', notice: knownMessage(t.msg, hostTr), rows: [...this.list.values()] }); return; }
      const msgs = await fetchTranscript(d, t, s.id);
      // The path names the editor tab, so it takes the translated stand-in title; the document below keeps English.
      const uri = vscode.Uri.from({ scheme: SCHEME, path: `/${webTabTitle(s.title, hostTr).replace(/[\\/\s]+/g, ' ').slice(0, 60)}.md`, query: String(++this.seq) });
      this.docs.set(uri.toString(), webMarkdown(s, msgs));
      const td = await vscode.workspace.openTextDocument(uri);
      try { await vscode.languages.setTextDocumentLanguage(td, 'markdown'); } catch { /* plain text */ }
      await vscode.window.showTextDocument(td, { preview: false });
    } catch (e) { this.fail(e, [...this.list.values()]); }
  }

  /** Web-tab-only notice; the message never holds the token. */
  private fail(e: unknown, rows: WebSession[] = []): void {
    this.log('web sessions', e);
    // An aborted fetch is a timeout; other errors show their message, translated when it is a known one.
    const why = (e as Error)?.name === 'AbortError' ? vscode.l10n.t('the request timed out') : knownMessage((e as Error)?.message, hostTr) || vscode.l10n.t('unknown error');
    this.post({ type: 'webList', notice: vscode.l10n.t('Web sessions unavailable: {0}', why), rows });
  }
}
