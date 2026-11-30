/**
 * Pure display helpers. They are self-contained (no outer references except each other and the page globals msgFill,
 * msgPlural and L_SHARED) because the webview embeds their source via Function.toString(); Node checks import the same
 * functions.
 */
import { msgFill as hostFill, msgPlural as hostPlural } from './l10nTable';
import { SHARED_STRINGS } from './stringsSidebar';

// Aliases with the names of the page globals, so the copied function source resolves in both places.
const msgFill = hostFill;
const msgPlural = hostPlural;
const L_SHARED: Record<keyof typeof SHARED_STRINGS, string> = SHARED_STRINGS; // English in Node, translated in the page

// Day group keys, not display text: the sidebar translates them where it shows a group header.
export const DAY_ORDER = ['All Sessions', 'Yesterday', 'This Week', 'Older'];

/** Short relative time: now, 28m, 1h, 3d, 2w, 4mo, 1y. */
export function shortAgo(ms: number, now: number, t = L_SHARED): string {
  const s = Math.max(0, Math.floor((now - ms) / 1000));
  if (s < 60) { return t.now; }
  const m = Math.floor(s / 60);
  if (m < 60) { return msgFill(t.shortMin, m); }
  const h = Math.floor(m / 60);
  if (h < 24) { return msgFill(t.shortHour, h); }
  const d = Math.floor(h / 24);
  if (d < 7) { return msgFill(t.shortDay, d); }
  if (d < 30) { return msgFill(t.shortWeek, Math.floor(d / 7)); }
  if (d < 365) { return msgFill(t.shortMonth, Math.floor(d / 30)); }
  return msgFill(t.shortYear, Math.floor(d / 365));
}

/** Words for a dot: Running, Waiting for you, Unread (approximate), Background agents running or Idle, then every other state it has at once (also), plus the window when known. */
export function dotText(d: { s: string; also?: string[]; win?: string }, t = L_SHARED): string {
  const w = d.win === 'this' ? t.winThis : d.win === 'other' ? t.winOther : '';
  const x = w ? '. ' + w : '';
  const word = (k: string): string => k === 'running' ? t.dotRunning : k === 'waiting' ? t.dotWaiting : k === 'unread' ? t.dotUnread : k === 'background' ? t.dotBackground : t.dotIdle;
  const more = d.also && d.also.length ? '. ' + msgFill(t.dotAlso, d.also.map(word).join(', ')) : '';
  return word(d.s) + more + x;
}

/** Attributes of a dot element: class (state, plus m2 or m3 when two or three states alternate their colors, and c1-, c2-, c3- classes naming each state for the animation). Classes only: the webviews' CSP blocks inline style attributes. The primary color stays the plain fallback when animation is off. */
export function dotAttrs(d: { s: string; also?: string[] }): string {
  const all = [d.s].concat(d.also || []).slice(0, 3);
  if (all.length < 2) { return 'class="dot ' + d.s + '"'; }
  return 'class="dot ' + d.s + ' m' + all.length + ' ' + all.map((k, i) => 'c' + (i + 1) + '-' + k).join(' ') + '"';
}

/** Day group of a last-active time: All Sessions (today), Yesterday, This Week (rolling last 7 days, excluding today and yesterday) or Older. */
export function dayBucket(ms: number, now: number): string {
  const t = new Date(now);
  t.setHours(0, 0, 0, 0);
  const today = t.getTime();
  if (ms >= today) { return 'All Sessions'; }
  const y = new Date(today);
  y.setDate(y.getDate() - 1);
  if (ms >= y.getTime()) { return 'Yesterday'; }
  return ms >= now - 7 * 86400000 ? 'This Week' : 'Older';
}

/** Duration such as "2h 14m", "5m", "1d 3h" or "<1m". */
export function durText(first: number, last: number, t = L_SHARED): string {
  const m = Math.floor(Math.max(0, last - first) / 60000);
  if (m < 1) { return t.underMinute; }
  if (m < 60) { return msgFill(t.shortMin, m); }
  const h = Math.floor(m / 60);
  if (h < 24) { return msgFill(t.hoursMinutes, h, m % 60); }
  return msgFill(t.daysHours, Math.floor(h / 24), h % 24);
}

export function sizeText(bytes: number, t = L_SHARED): string {
  if (bytes < 1024) { return msgFill(t.bytes, bytes); }
  if (bytes < 1048576) { return msgFill(t.kilobytes, Math.round(bytes / 1024)); }
  return msgFill(t.megabytes, (bytes / 1048576).toFixed(1));
}

/** "$1.23 · +120/-30 lines · opus, sonnet"; only the parts the chat has, "" when none. */
export function costText(r: { cost?: number; add?: number; rem?: number; models?: string[] }, t = L_SHARED): string {
  const p: string[] = [];
  if (r.cost && r.cost > 0) { p.push(r.cost < 0.01 ? t.costUnderCent : '$' + r.cost.toFixed(2)); }
  if (r.add || r.rem) { p.push(msgFill(t.costLines, r.add || 0, r.rem || 0)); }
  if (r.models && r.models.length) { p.push(r.models.join(', ')); }
  return p.join(' · ');
}

/** "42 messages · 2h 14m · 3 files edited · 120 KB · $1.23 · +120/-30 lines · opus". */
export function statsText(r: { msgs: number; first: number; last: number; edited: number; size: number;
  cost?: number; add?: number; rem?: number; models?: string[] }, t = L_SHARED): string {
  const p: string[] = [msgPlural(r.msgs, t.messagesOne, t.messagesMany)];
  if (r.last > r.first) { p.push(durText(r.first, r.last, t)); }
  if (r.edited > 0) { p.push(msgPlural(r.edited, t.filesEditedOne, t.filesEditedMany)); }
  p.push(sizeText(r.size, t));
  const c = costText(r, t);
  if (c) { p.push(c); }
  return p.join(' · ');
}

/** Token count in words: 950, 164k, 1M, 1.2M. */
export function tokText(n: number, t = L_SHARED): string {
  if (n >= 1000000) { return msgFill(t.tokensMillions, Math.round(n / 100000) / 10); }
  return n >= 1000 ? msgFill(t.tokensThousands, Math.round(n / 1000)) : String(n);
}

/** Card stat: "82% (164k of 200k, opus-4-6)". */
export function ctxStat(c: { pct: number; tokens: number; window: number; model: string }, t = L_SHARED): string {
  return msgFill(t.contextStat, c.pct, tokText(c.tokens, t), tokText(c.window, t), c.model);
}

/** Card stat: "2.1M in, 340k out, 18M cache read, 1.2M cache write" (cumulative, compactions do not reset it). */
export function tokTotalText(n: { input: number; output: number; cacheRead: number; cacheWrite: number }, t = L_SHARED): string {
  return msgFill(t.tokenTotals, tokText(n.input, t), tokText(n.output, t), tokText(n.cacheRead, t), tokText(n.cacheWrite, t));
}

// Context thresholds, percent of the model window: the single source for the ring colors, the Nearly full status and the
// status bar count. Exported in a separate statement so the compiled functions keep the bare names the webview copy needs.
const CTX_WARN_PCT = 80, CTX_FULL_PCT = 90;
export { CTX_WARN_PCT, CTX_FULL_PCT };

/** Warning level of a context percent: 0 normal, 1 warning (from CTX_WARN_PCT), 2 error (from CTX_FULL_PCT). */
export function ctxLevel(pct: number): number {
  return pct >= CTX_FULL_PCT ? 2 : pct >= CTX_WARN_PCT ? 1 : 0;
}

/** Source of the helpers above, for the webview script. */
export const SHARED_SRC = [shortAgo, dotText, dotAttrs, dayBucket, durText, sizeText, costText, statsText, tokText, ctxStat, tokTotalText, ctxLevel]
  .map((f) => f.toString()).join('\n') + '\nconst CTX_WARN_PCT=' + CTX_WARN_PCT + ',CTX_FULL_PCT=' + CTX_FULL_PCT + ';' // read by ctxLevel in the page
  + '\nconst DAY_ORDER=' + JSON.stringify(DAY_ORDER) + ';\n';
