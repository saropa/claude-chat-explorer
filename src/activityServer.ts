/** The browser view of the Activity diagram: a local-only HTTP server that serves the page and streams live events to it. */
import * as http from 'http';
import { randomBytes } from 'crypto';
import { AddressInfo } from 'net';
import { ActivityEvent } from './activityMap';
import { AllChatsTracker } from './activityAll';
import { browserPage } from './activityHtml';
import { Tr } from './l10nTable';

/** What the server needs from the extension; passed in so the server has no dependency on VS Code and can be tested on its own. */
export interface ServerDeps {
  /** Title of the active project, shown at the top of the page. */
  projectTitle(): string;
  /** The chat in the focused tab (keeps its caption and waiting state), or ''. */
  currentId(): string;
  /** Every live chat id of this project. */
  liveIds(): string[];
  /** Display title of a chat, or '' when unknown. */
  titleOf(id: string): string;
  /** Tracker for this view's own read positions (shares the locator and colour book with the pane). */
  tracker: AllChatsTracker;
  /** Reveals a chat's session in VS Code (the same action as clicking it in the session list). */
  focusChat(id: string): Promise<void>;
  refreshMs(): number;
  fadeMs(): number;
  log(msg: string): void;
  /** Translator for the page (the extension passes hostTr); absent means English, as in the checks. */
  tr?: Tr;
  /** Display language of the page strings, for the page's lang attribute; absent means English. */
  lang?: string;
  /** Page strings. */
  texts: { subtitle: string; lost: string; unknownChat: string; focusSent: string; focusDone: string; focusFailed: string };
}

const FOCUS_BODY_MAX = 1024; // a focus request is one short id: anything bigger is refused unread, so a page cannot make the extension buffer a large body
const KEEPALIVE_MS = 15000; // proxies and browsers drop an idle stream; a comment line every 15 s keeps it open and reveals a dead peer

/**
 * One server per extension, bound to 127.0.0.1 on a random port and started on first use. Every request must carry the random token in its path
 * and the exact Host the URL was built with: the token keeps other local programs out, the Host check stops DNS-rebinding pages in the user's browser.
 * Nothing is read from the chat logs while no browser page is connected.
 */
export class ActivityServer {
  private server?: http.Server;
  private starting?: Promise<string>; // the start in flight: concurrent callers share it, so only one http.Server is ever created
  private readonly hosts = new Set<string>(); // extra exact Host values accepted besides 127.0.0.1:<port>: the forwarded address of a remote window
  private readonly token = randomBytes(18).toString('base64url');
  private port = 0;
  private readonly clients = new Set<http.ServerResponse>();
  private readonly bg = new Map<string, ActivityEvent>(); // chat key -> its latest background-task event, replayed to a page that connects later
  private timer?: ReturnType<typeof setInterval>;
  private keep?: ReturnType<typeof setInterval>;
  private busy = false;
  private again = false;
  private legendSig = '';
  private legendMsg = '';

  constructor(private readonly deps: ServerDeps) {}

  /** Number of connected pages (for tests and for the idle check). */
  get clientCount(): number { return this.clients.size; }

  /**
   * Accepts one more exact Host header value (e.g. `localhost:50123` or a tunnel hostname). In a remote window (SSH, WSL, Codespaces) the browser
   * reaches the server through the address asExternalUri returns, and sends that as Host; without this every request there would be refused.
   * Exact strings only, never a wildcard, so the DNS-rebinding protection stays.
   */
  allowHost(host: string): void { if (host) { this.hosts.add(host.toLowerCase()); } }

  /** Starts the server if needed and returns the page URL. Rejects when no port can be bound. */
  start(): Promise<string> {
    // A second call while the first is still binding must not create a second server (the first would leak and its port would be lost).
    this.starting ??= this.bind().finally(() => { this.starting = undefined; });
    return this.starting;
  }

  private async bind(): Promise<string> {
    if (!this.server) {
      const srv = http.createServer((req, res) => this.handle(req, res));
      await new Promise<void>((ok, fail) => {
        srv.once('error', fail);
        srv.listen(0, '127.0.0.1', () => { srv.removeListener('error', fail); ok(); }); // loopback only: never reachable from the network
      });
      // A later socket error must not crash the extension host; it is logged.
      srv.on('error', (e) => this.deps.log('activity server error: ' + String(e)));
      this.port = (srv.address() as AddressInfo).port;
      this.server = srv;
      this.deps.log(`activity server listening on 127.0.0.1:${this.port}`);
    }
    return `http://127.0.0.1:${this.port}/${this.token}/`;
  }

  /** Closes the stream of every page and stops the server. */
  dispose(): void {
    this.stopWork();
    for (const c of this.clients) { c.end(); }
    this.clients.clear();
    this.server?.close();
    this.server = undefined;
    this.starting = undefined;
  }

  /** Routes one request; anything but a GET (or the one POST, /focus) with the right Host and token is a plain 404 that reveals nothing. */
  private handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1'), base = `/${this.token}/`;
    // Host must be exactly what a URL we handed out uses (the loopback address, or the forwarded address allowed with allowHost);
    // a rebinding page reaches this server under its own hostname and is refused.
    const host = (req.headers.host ?? '').toLowerCase();
    if ((req.method !== 'GET' && req.method !== 'POST') || (host !== `127.0.0.1:${this.port}` && !this.hosts.has(host)) || !url.pathname.startsWith(base)) { this.deny(res); return; }
    const rest = url.pathname.slice(base.length);
    if (req.method === 'POST') { if (rest === 'focus') { this.focus(req, res, host); } else { this.deny(res); } return; }
    if (rest === '') { this.page(res); } else if (rest === 'events') { this.stream(req, res); } else { this.deny(res); }
  }

  /** Chat ids the page can show (the legend's): the only ids a focus request may name. */
  private shownIds(): string[] {
    const cur = this.deps.currentId(), live = this.deps.liveIds();
    return [...new Set(cur ? [cur, ...live] : live)];
  }

  /**
   * POST /focus {chat}: reveals that chat's session in VS Code. This is the one request that changes anything, so it is stricter than the reads:
   * the Origin must be present and name this very server (a page on another site cannot forge it), the body must be small JSON, and the id must be
   * one the legend shows. Every refusal is the same 404; only a handler that fails gives a different answer (500), so the page can say it failed.
   */
  private focus(req: http.IncomingMessage, res: http.ServerResponse, host: string): void {
    let origin = '';
    try { origin = new URL(String(req.headers.origin ?? '')).host.toLowerCase(); } catch { /* missing or malformed: refused below */ }
    // A JSON content type cannot be sent by a plain cross-site form, so requiring it adds to the Origin check.
    const jsonBody = String(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json');
    if (!origin || origin !== host || !jsonBody) { req.resume(); this.deny(res); return; }
    let body = '', over = false;
    req.setEncoding('utf8');
    req.on('data', (c: string) => {
      if (over) { return; }
      body += c;
      if (body.length > FOCUS_BODY_MAX) { over = true; body = ''; this.deny(res); }
    });
    req.on('end', () => {
      if (over) { return; }
      let id = '';
      try { id = String((JSON.parse(body) as { chat?: unknown }).chat ?? ''); } catch { /* not JSON: refused below */ }
      if (!id || !this.shownIds().includes(id)) { this.deny(res); return; }
      this.deps.focusChat(id).then(() => {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end('{"ok":true}');
      }, (e) => {
        this.deps.log('activity server: focus failed: ' + String(e));
        res.writeHead(500, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
        res.end('Failed');
      });
    });
  }

  /** The one answer for every refused request: the same body whatever was wrong, so a probe learns nothing. */
  private deny(res: http.ServerResponse): void { res.writeHead(404, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); res.end('Not found'); }

  private page(res: http.ServerResponse): void {
    const t = this.deps.texts, html = browserPage({ title: this.deps.projectTitle(), fadeMs: this.deps.fadeMs(), subtitle: t.subtitle, lost: t.lost, focus: { sent: t.focusSent, done: t.focusDone, failed: t.focusFailed }, lang: this.deps.lang }, this.deps.tr);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    res.end(html);
  }

  /** Opens one event stream: the current state first (so the page is not blank), then live messages until the page closes. */
  private stream(req: http.IncomingMessage, res: http.ServerResponse): void {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' });
    this.clients.add(res);
    const first = this.clients.size === 1;
    // The first page after an idle spell starts from the end of every log, so nothing old replays.
    if (first) { this.deps.tracker.clear(); this.bg.clear(); this.legendSig = ''; this.legendMsg = ''; }
    this.write(res, { type: 'fade', ms: this.deps.fadeMs() });
    this.write(res, { type: 'reset' });
    if (this.bg.size) { this.write(res, { type: 'events', events: [...this.bg.values()] }); }
    if (this.legendMsg) { res.write(this.legendMsg); }
    // The stream is closed by the browser (tab closed, reload); the last one out stops all polling.
    req.on('close', () => { this.clients.delete(res); if (!this.clients.size) { this.stopWork(); } });
    if (first) { this.startWork(); }
  }

  private write(res: http.ServerResponse, m: unknown): void { res.write(`data: ${JSON.stringify(m)}\n\n`); }

  private broadcast(m: unknown): void { for (const c of this.clients) { this.write(c, m); } }

  /** Starts polling and keep-alives; only runs while a page is connected. */
  private startWork(): void {
    this.stopWork();
    this.timer = setInterval(() => this.poke(), this.deps.refreshMs());
    this.keep = setInterval(() => { for (const c of this.clients) { c.write(': keep-alive\n\n'); } }, KEEPALIVE_MS);
    this.poke();
  }

  private stopWork(): void {
    if (this.timer) { clearInterval(this.timer); this.timer = undefined; }
    if (this.keep) { clearInterval(this.keep); this.keep = undefined; }
  }

  /** One refresh of every live chat, pushed to every page; a check still running makes the next one wait (one more run after it). */
  private poke(): void {
    if (!this.clients.size) { return; }
    if (this.busy) { this.again = true; return; }
    this.busy = true;
    const cur = this.deps.currentId(), live = this.deps.liveIds();
    void this.deps.tracker.check(cur, live).then((r) => {
      for (const e of r.events) {
        // Remember the latest background state per chat for pages that connect later; a zero count removes it.
        if (e.t === 'bg') { if (e.shell || e.agent) { this.bg.set(e.ch, e); } else { this.bg.delete(e.ch); } }
      }
      if (r.events.length && this.clients.size) { this.broadcast({ type: 'events', events: r.events }); }
      const ids = this.shownIds();
      this.sendLegend(ids.map((id) => ({ id, title: this.deps.titleOf(id) || this.deps.texts.unknownChat, col: r.colors.get(id) ?? '' })));
    }).catch((e) => this.deps.log('activity server check failed: ' + String(e))).finally(() => {
      this.busy = false;
      if (this.again) { this.again = false; this.poke(); }
    });
  }

  /** The legend goes out only when it changed, and is kept so a page that connects later gets it at once. */
  private sendLegend(chats: { id: string; title: string; col: string }[]): void {
    const sig = JSON.stringify(chats);
    if (sig === this.legendSig) { return; }
    this.legendSig = sig;
    this.legendMsg = `data: ${JSON.stringify({ type: 'legend', chats })}\n\n`;
    for (const c of this.clients) { c.write(this.legendMsg); }
  }
}
