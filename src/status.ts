/** Chat status definitions, shared by the extension and the webview script. Change thresholds here. */
import { CTX_WARN_PCT } from './group';
import { msgFill as hostFill } from './l10nTable';
import { SIDEBAR_STRINGS } from './stringsSidebar';

// statusTips is copied into the page as source, so it may only use bare names: these two are page globals there.
const msgFill = hostFill;
const L_SIDEBAR: Record<keyof typeof SIDEBAR_STRINGS, string> = SIDEBAR_STRINGS; // English in Node, translated in the page

// Not exported on purpose: statusesOf is stringified into the webview and must see bare names.
const ACTIVE_DOTS = ['running', 'waiting', 'unread', 'background']; // Active: open chats that are running, waiting for you, unread or waiting on background agents (dots exist only for open chats)
const ABANDONED_MS = 30 * 24 * 60 * 60 * 1000; // Abandoned: last active longer ago than this
const TINY_MAX_MSGS = 3; // Tiny: this many messages or fewer (but not zero)
const HUGE_MIN_MSGS = 300; // Huge: this many messages or more
const HUGE_BYTES = 10 * 1024 * 1024; // Huge: or a file larger than this
const NEARLY_PCT = CTX_WARN_PCT; // Nearly full: context window this full or more (same step as the ring's warning color)

export const STATUS_KEYS = ['normal', 'active', 'empty', 'tiny', 'huge', 'nearly', 'abandoned', 'pinned'];
/**
 * Filter list tooltips, filled with the thresholds above; Mid-size is the plain-words name of the key 'normal' (kept so
 * saved filters still load). `t`: the string table (translated by the page or the host).
 */
export function statusTips(t = L_SIDEBAR): { [k: string]: string } {
  return {
    normal: msgFill(t.stMidSizeTip, TINY_MAX_MSGS + 1, HUGE_MIN_MSGS - 1, HUGE_BYTES / 1048576, ABANDONED_MS / 86400000, NEARLY_PCT),
    active: t.stActiveTip,
    empty: t.stEmptyTip,
    tiny: msgFill(t.stTinyTip, TINY_MAX_MSGS),
    huge: msgFill(t.stHugeTip, HUGE_MIN_MSGS, HUGE_BYTES / 1048576),
    nearly: msgFill(t.stNearlyTip, NEARLY_PCT),
    abandoned: msgFill(t.stAbandonedTip, ABANDONED_MS / 86400000),
    pinned: t.stPinnedTip,
  };
}

/** Display name of each status key. `t`: the string table (translated by the page or the host). */
export function statusLabels(t = L_SIDEBAR): { [k: string]: string } {
  return {
    normal: t.stMidSize, active: t.stActive, empty: t.stEmpty, tiny: t.stTiny, huge: t.stHuge, nearly: t.stNearly, abandoned: t.stAbandoned, pinned: t.stPinned,
  };
}

/** Every status of a chat; a chat can have several. 'normal' (shown as Mid-size) only when it has none of the others. */
export function statusesOf(r: { msgs: number; last: number; size: number; ctx?: { pct: number } }, pinned: boolean, now: number, dot?: string): string[] {
  const out: string[] = [];
  const age = now - r.last;
  if (dot && ACTIVE_DOTS.includes(dot)) { out.push('active'); }
  if (r.msgs === 0) { out.push('empty'); }
  else if (r.msgs <= TINY_MAX_MSGS) { out.push('tiny'); }
  if (r.msgs >= HUGE_MIN_MSGS || r.size > HUGE_BYTES) { out.push('huge'); }
  if (r.ctx && r.ctx.pct >= NEARLY_PCT) { out.push('nearly'); }
  if (age > ABANDONED_MS) { out.push('abandoned'); }
  if (pinned) { out.push('pinned'); }
  return out.length ? out : ['normal'];
}

/** Constants and function source for the webview script. */
export const STATUS_SRC = [
  'const ACTIVE_DOTS=' + JSON.stringify(ACTIVE_DOTS), 'ABANDONED_MS=' + ABANDONED_MS, 'TINY_MAX_MSGS=' + TINY_MAX_MSGS,
  'HUGE_MIN_MSGS=' + HUGE_MIN_MSGS, 'HUGE_BYTES=' + HUGE_BYTES, 'NEARLY_PCT=' + NEARLY_PCT,
  'STATUS_KEYS=' + JSON.stringify(STATUS_KEYS),
].join(',') + ';\n' + [statusesOf, statusTips, statusLabels].map((f) => f.toString()).join('\n')
  // Built in the page, so the names and tooltips come from the page's translated table.
  + '\nconst STATUS_LABELS=statusLabels(L_SIDEBAR),STATUS_TIPS=statusTips(L_SIDEBAR);\n';
