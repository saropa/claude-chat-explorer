/**
 * Open Work model: pure, self-contained functions (no outer references except each other) because the page
 * embeds their source via Function.toString(); node checks import the same functions.
 * Git rules (To finish, Ready to tidy, Ready to remove) and pull request rules (failing checks, review state, checks pending).
 * Display text comes from the page globals L_STATUS, L_REASON, msgFill, msgPlural and msgKnown. In Node (the host and the
 * checks) the aliases below stand in for them and give English. State and tag values stay English: they are compared.
 */

import { msgFill as hostFill, msgPlural as hostPlural } from './l10nTable';
import { STATUS_REASON_STRINGS, STATUS_STRINGS } from './stringsStatus';

// Not exported on purpose: the functions below are copied into the page as source, where the page declares these names.
const msgFill = hostFill;
const msgPlural = hostPlural;
const msgKnown = (s: string): string => s; // Node side: reasons are already English
const L_STATUS: Record<keyof typeof STATUS_STRINGS, string> = STATUS_STRINGS; // English in Node, translated in the page
const L_REASON: Record<keyof typeof STATUS_REASON_STRINGS, string> = STATUS_REASON_STRINGS;

export const BAND_ORDER = ['needs', 'finish', 'waiting', 'tidy', 'idle'];
/** Table keys of the band names and of the row chip text per band (the idle band has no chip), for the page's translated copies. */
const BAND_LABEL_KEYS = { needs: 'bandNeeds', finish: 'bandFinish', waiting: 'bandWaiting', tidy: 'bandTidy', idle: 'bandIdle' } as const;
const BAND_CHIP_KEYS = { needs: 'chipNeeds', finish: 'chipFinish', waiting: 'chipWaiting', tidy: 'chipTidy' } as const;
const GROUP_LABEL_KEYS = { needs: 'grpMove', finish: 'grpMove', waiting: 'grpProgress', tidy: 'grpRemove', idle: 'grpElse' } as const;
/** English band names and chip text, for the host and the checks (the page builds translated ones, see WORK_MODEL_SRC). */
const englishOf = (keys: { [k: string]: keyof typeof STATUS_STRINGS }): { [k: string]: string } => Object.fromEntries(Object.entries(keys).map(([k, v]) => [k, STATUS_STRINGS[v]]));
export const BAND_LABEL: { [k: string]: string } = englishOf(BAND_LABEL_KEYS);
export const BAND_CHIP: { [k: string]: string } = englishOf(BAND_CHIP_KEYS);

/**
 * Band of a row from its dot state and, when known, its git view g (ok, files, ahead, gone, up, merged, isDef, ready; a worktree row adds wt and locked).
 * g.pr, when a pull request is open on the branch, has review ('approved', 'changes requested', 'review requested' or ''), draft and checks
 * ('failing', 'pending', 'passing', 'none', or anything else while unknown). First matching rule wins.
 * Unknown facts (g missing or not ok, checks still loading) never move a row: it is placed from the facts it has.
 */
export function bandOf(dot: string, g?: any, last?: number, now?: number): string {
  if (g && g.wt) {
    if (g.prOnly) { // an open pull request on a branch with no chat and no worktree: placed from the pull request alone
      const q = g.pr;
      if (!q) { return 'idle'; }
      return q.checks === 'failing' || q.review === 'changes requested' || (q.review === 'approved' && (q.checks === 'passing' || q.checks === 'none')) ? 'finish' : 'waiting';
    }
    if (g.locked || !g.ok) { return 'idle'; }
    if (g.pr && g.pr.checks === 'failing') { return 'finish'; }
    if (g.files > 0 || g.ahead > 0) { return 'finish'; }
    return g.ready ? 'tidy' : 'idle';
  }
  if (dot === 'waiting' || dot === 'unread') { return 'needs'; }
  const p = g && g.ok ? g.pr : undefined;
  if (p && p.checks === 'failing') { return 'finish'; }
  if (dot === 'running' || dot === 'background') { return 'waiting'; }
  if (g && g.ok) {
    if (g.files > 0 || g.ahead > 0) { return 'finish'; }
    if (p) { return p.review === 'changes requested' || (p.review === 'approved' && (p.checks === 'passing' || p.checks === 'none')) ? 'finish' : 'waiting'; }
    const old = typeof last === 'number' && typeof now === 'number' && now - last >= 3 * 86400000;
    if (g.gone || g.ready || (g.merged && !g.isDef) || (old && (g.up || g.isDef || g.merged))) { return 'tidy'; }
  }
  return 'idle';
}

/** Group headers of the Open Work page (same keys as the bands, so the saved "turned off" list keeps its meaning). The page merges finish into needs: one ranked "Your move" group. */
export const GROUP_LABEL: { [k: string]: string } = Object.fromEntries(Object.entries(GROUP_LABEL_KEYS).map(([k, v]) => [k, STATUS_STRINGS[v]])); // English

/**
 * The one verdict of a Project status row: state (one short word or phrase), group (needs, finish, waiting, tidy, idle), reason (at most 6 words),
 * full (the same reason as one plain sentence, for the tooltip), tags (secondary facts, the page shows two at most), todo (the imperative headline: Answer, Read, Fix checks on, Address review on, Merge, Commit, Push, Remove worktree, Prune; empty when nothing is asked of the owner)
 * and rank (urgency inside the Your move group, lower first: waiting session, unread, missing worktree, failing checks, changes requested, approved PR, uncommitted, unpushed).
 * i: name, defName, isDef, local, remote, stray ({git}), wt (null or {missing, main, locked, known, files, unpushed, behind, gone, merged}), a and bh (commits ahead of and behind the default branch, undefined when not read),
 *    up (the branch has a remote branch), gone, merged (merged into the default branch), pr (null or {n, checks, review, draft}), chat ('waiting', 'unread', 'running', 'background' or ''),
 *    chatTitle (title of the chat that is waiting or unread, for the unread reason).
 * First matching rule wins; unknown facts never move a row into a worse group.
 */
export function workVerdict(i: any): { state: string; group: string; reason: string; full: string; tags: string[]; todo: string; rank: number } {
  const out = (state: string, group: string, reason: string, full?: string, tags?: string[], todo?: string, rank?: number) => ({ state, group, reason, full: full || reason, tags: tags || [], todo: todo || '', rank: rank === undefined ? 9 : rank });
  // A chat title cut to 40 characters; '' when there is none, so the caller picks the untitled sentence.
  const ttl = (x: any): string => { const t = String(x || '').trim(); return t.length > 40 ? t.slice(0, 39) + '…' : t; };
  const L = L_STATUS;
  const dn = i.defName || 'main', w = i.wt, pr = i.pr;
  const tags: string[] = [];
  if (w && w.locked && !w.main) { tags.push('locked'); }
  if (pr && pr.draft) { tags.push('draft'); }
  if (i.gone) { tags.push('remote branch deleted'); }
  if (w && w.main && !i.isDef) { tags.push('main checkout'); }
  if (i.stray) { return out('Leftover folder', 'tidy', L.vNotWorktree, i.stray.git ? L.vStrayGitFull : L.vStrayPlainFull, tags, L.todoRemoveLeftover, 8); }
  const files = w && w.known ? w.files || 0 : 0;
  const never = !w && i.local && !i.up && !i.gone && !i.isDef && typeof i.a === 'number' && i.a > 0; // a branch with no worktree that was never pushed
  const unp = w && w.known ? w.unpushed || 0 : never ? i.a : 0;
  const bh = typeof i.bh === 'number' ? i.bh : w ? w.behind || 0 : 0;
  // Appends "N behind X" to a finished sentence when the branch is behind.
  const behind = (text: string): string => bh > 0 ? msgFill(L.vBehindSuffix, text, bh, i.isDef ? 'origin' : dn) : text;
  // Adds the check and review state to the start of a pull request sentence.
  const prState = (text: string, p: any): string => {
    const c = p.checks === 'passing' ? L.prChecksPassing : p.checks === 'failing' ? L.prChecksFailing : p.checks === 'pending' ? L.prChecksRunning : '';
    const r = p.review === 'approved' ? L.prApproved : p.review === 'review requested' ? L.prNeedsReview : '';
    const t = c ? msgFill(c, text) : text;
    return r ? msgFill(r, t) : t;
  };
  const prWord = (p: any): string => prState('#' + p.n, p);
  const prFull = (p: any): string => prState(msgFill(L.prIsOpen, p.n), p);
  if (i.chat === 'waiting') { return out('Needs you', 'needs', L.vWaiting, L.vWaitingFull, tags, ttl(i.chatTitle) ? msgFill(L.todoAnswerTitled, ttl(i.chatTitle)) : L.todoAnswer, 0); }
  if (i.chat === 'unread') {
    const title = ttl(i.chatTitle);
    return out('Needs you', 'needs', title ? msgFill(L.vUnreadTitled, title) : L.vUnread, L.vUnreadFull, tags, title ? msgFill(L.todoReadTitled, title) : L.todoRead, 1);
  }
  if (w && w.missing) { return out('Needs you', 'needs', L.vWtGone, L.vWtGoneFull, tags, L.todoPrune, 2); }
  if (pr && pr.checks === 'failing') { return out('PR failing', 'needs', msgFill(L.vChecksFailing, pr.n), msgFill(L.vChecksFailingFull, pr.n), tags, msgFill(L.todoFixChecks, pr.n), 3); }
  if (pr && pr.review === 'changes requested') { return out('Needs you', 'needs', msgFill(L.vChangesRequested, pr.n), msgFill(L.vChangesRequestedFull, pr.n), tags, msgFill(L.todoAddressReview, pr.n), 4); }
  if (i.chat === 'running' || i.chat === 'background') { return out('Working…', 'waiting', '', L.vWorkingFull, tags); }
  if (files > 0) {
    const short = msgPlural(files, L.vUncommittedOne, L.vUncommittedMany), long = msgPlural(files, L.vNotCommittedOne, L.vNotCommittedMany);
    return out('Dirty', 'finish', unp > 0 ? msgFill(L.vPlusUnpushed, short, unp) : short,
      behind(unp > 0 ? msgPlural(unp, L.vPlusNotPushedOne, L.vPlusNotPushedMany, long) : long), tags, msgPlural(files, L.todoCommitOne, L.todoCommitMany), 6);
  }
  if (unp > 0) {
    const text = never ? msgPlural(unp, L.vNeverPushedOne, L.vNeverPushedMany) : msgPlural(unp, L.syncNotPushedOne, L.syncNotPushedMany);
    return out('Unpushed', 'finish', text, behind(text), tags, msgPlural(unp, L.todoPushOne, L.todoPushMany), 7);
  }
  if (pr && pr.review === 'approved' && (pr.checks === 'passing' || pr.checks === 'none')) { return out('Needs you', 'needs', msgFill(L.vApproved, pr.n), msgFill(L.vApprovedFull, pr.n), tags, msgFill(L.todoMerge, pr.n), 5); }
  if (pr) { return out('PR open', 'waiting', prWord(pr), prFull(pr), tags); }
  const same = !i.isDef && !w?.main && typeof i.a === 'number' && i.a === 0;
  if (!i.isDef && !(w && (w.main || w.locked || w.ws || (!w.known && !w.missing))) && (i.merged || same || i.gone || (w && w.merged === true))) {
    const td = w ? L.todoRemoveWorktree : L.todoDeleteBranch;
    if (same) { return out('Merged clean', 'tidy', msgFill(L.vSameAs, dn), msgFill(w ? L.vSameAsWt : L.vSameAsBranch, dn), tags, td, 8); }
    if (i.gone && !i.merged) { return out('Merged clean', 'tidy', L.vGoneNothing, L.vGoneNothingFull, tags, td, 8); }
    return out('Merged clean', 'tidy', msgFill(L.vMergedInto, dn), msgFill(w ? L.vMergedIntoWt : L.vMergedInto, dn), tags);
  }
  if (!i.local && i.remote) { return out('Remote only', 'idle', L.vRemoteOnly, typeof i.a === 'number' && i.a > 0 ? msgPlural(i.a, L.vRemoteOnlyAheadOne, L.vRemoteOnlyAheadMany, dn) : L.vRemoteOnly, tags); }
  if (bh > 0 && !(typeof i.a === 'number' && i.a > 0)) { return out('Behind', 'idle', msgFill(L.vBehindNoWork, bh, i.isDef ? 'origin' : dn), msgFill(L.vBehindNothing, bh, i.isDef ? 'origin' : dn), tags); }
  if (typeof i.a === 'number' && i.a > 0 && i.local) {
    const full = bh > 0 ? msgPlural(i.a, L.vPushedBehindFullOne, L.vPushedBehindFullMany, bh, dn) : msgPlural(i.a, L.vPushedNoPrFullOne, L.vPushedNoPrFullMany);
    return out('No PR', 'idle', msgPlural(i.a, L.vPushedNoPrOne, L.vPushedNoPrMany), full, tags);
  }
  if (w && !w.known) { return out('Idle', 'idle', L.vGitNotRead, msgFill(L.vGitNotReadFull, msgKnown(w.unread || 'unknown')), tags); } // w.unread is an English reason code
  return out('Idle', 'idle', L.vNothingOpen, L.vNothingOpen, tags);
}

/** Rows per group, as the page lists them: the one source of every number shown next to a group. */
export type GroupCounts = { needs: number; finish: number; waiting: number; tidy: number; idle: number };

/**
 * The answer-first line above the groups: "proj — Next: Answer the question in "X" · 2 more need you · 1 waiting". Zero parts are left out.
 * counts: rows per group (the page passes the counts of the rows it lists; finish counts with needs). project: name put in front, left out when empty.
 * next: the todo of the top row of Your move; without it the line reads "3 need you".
 */
export function workHeadline(counts: GroupCounts, complete = true, project = '', next = ''): string {
  const lead = project ? project + ' — ' : '';
  const n = counts.needs + counts.finish + counts.waiting + counts.tidy + counts.idle;
  const L = L_STATUS;
  if (!n) { return lead + (complete ? L.hlNoBranches : L.hlNoBranchesPartial); }
  const parts: string[] = [], mv = counts.needs + counts.finish;
  if (mv && next) { parts.push(msgFill(L.hlNext, next)); if (mv > 1) { parts.push(msgFill(L.hlMoreNeedYou, mv - 1)); } }
  else if (mv) { parts.push(msgPlural(mv, L.hlNeedsYouOne, L.hlNeedsYouMany)); }
  if (counts.waiting) { parts.push(msgFill(L.hlWaiting, counts.waiting)); }
  if (counts.tidy) { parts.push(msgFill(L.hlCleanUp, counts.tidy)); }
  if (!parts.length) { parts.push(complete ? L.hlNothing : L.hlNothingSoFar); }
  return lead + parts.join(' · ');
}

/** Plain-words English count: 1 file, 2 files. Only for summaryOf, whose copied document stays English; page text uses msgPlural. */
export function countWord(n: number, one: string, many?: string): string { return n + ' ' + (n === 1 ? one : many || one + 's'); }

/** One plain sentence on what to do next, from the dot state and the git view. */
export function nextStep(dot: string, g?: any): string {
  const L = L_STATUS;
  if (dot === 'waiting') { return L.nsWaiting; }
  if (dot === 'unread') { return L.nsUnread; }
  if (dot === 'running') { return L.nsRunning; }
  if (dot === 'background') { return L.nsBackground; }
  if (!g || !g.ok) { return L.nsUnknown; }
  const pr = g.pr ? g.pr.n : 0; // 0: no open pull request
  if (pr && g.pr.checks === 'failing') { return msgFill(L.nsCheckFailing, pr); }
  const todo: string[] = [];
  if (g.files > 0) { todo.push(msgPlural(g.files, L.nsCommitOne, L.nsCommitMany)); }
  if (g.ahead > 0) { todo.push(msgPlural(g.ahead, L.nsPushOne, L.nsPushMany)); }
  if (todo.length) { return msgFill(todo.length > 1 ? L.nsOpenWorkThen : L.nsOpenWork, todo[0], todo[1]); } // two steps use the "then" sentence
  if (pr) { return msgFill(g.pr.review === 'changes requested' ? L.nsChangesRequested : g.pr.review === 'approved' && (g.pr.checks === 'passing' || g.pr.checks === 'none') ? L.nsApproved : L.nsWaitingPr, pr); }
  if (g.ready) { return L.nsWorktreeDone; }
  if (g.gone) { return L.nsGone; }
  if (g.merged && !g.isDef) { return L.nsMerged; }
  return L.nsNothing;
}

/** Row order: 'recent' (newest first, the default) or 'name' (title). */
export function rowCmp(mode?: string): (a: any, b: any) => number {
  const byLast = (a: any, b: any): number => b.last - a.last;
  const text = (k: string) => (a: any, b: any): number => String(a[k] || '').toLowerCase().localeCompare(String(b[k] || '').toLowerCase()) || byLast(a, b);
  const base = mode === 'name' ? text('title') : byLast;
  return (a: any, b: any): number => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || base(a, b); // pinned chats first
}

/** Rows by band (newest first unless sort says otherwise); every band is present, empty or not. bandFn(row, dot) places a row (the page uses it to hold rows still while they are hovered). */
export function bandRows(rows: Array<{ id: string; last: number }>, dots: { [id: string]: { s: string } }, bandFn?: (r: any, dot: string) => string, sort?: string): { [band: string]: any[] } {
  const out: { [band: string]: any[] } = { needs: [], finish: [], waiting: [], tidy: [], idle: [] };
  const place = bandFn || function (r: any, dot: string): string { return bandOf(dot); };
  const sorted = rows.slice().sort(rowCmp(sort));
  for (const r of sorted) { out[place(r, dots[r.id] ? dots[r.id].s : 'idle')].push(r); }
  return out;
}

/**
 * True when a linked worktree is Ready to remove: not the main checkout, not locked, not a workspace folder, no open chat in it,
 * clean, nothing unpushed (or upstream gone), and merged (or upstream gone). A worktree whose folder is missing is ready to prune.
 * This is a read-only marker: nothing is ever removed by the extension.
 */
export function wtReady(w: any, g: any, open: boolean): boolean {
  if (!w || w.main || w.locked || w.ws || open || (g && g.pr)) { return false; }
  if (w.missing) { return true; }
  if (!g || !g.ok || g.files > 0) { return false; }
  if (!(g.ahead === 0 || g.gone)) { return false; }
  return w.merged === true || !!g.gone;
}

/**
 * What a Mark done remembers: the chat part (last message time, dot state), the git part (branch, files, ahead; empty while git is unknown)
 * and the pull request part (number, review state, checks failing yes or no; empty while the pull request layer has not answered or there is no pull request).
 * Only failing is kept from the checks, so pending turning to passing never brings a row back.
 */
export function fingerprint(dot: string, last: number, g?: any): string {
  // A long branch name (or one holding the # and | separators) is replaced by a short hash, so the whole fingerprint stays well under the 200 characters the host stores.
  const hash = (s: string): string => {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 'h' + (h2 >>> 0).toString(16) + (h1 >>> 0).toString(16);
  };
  const br = g && g.ok ? String(g.branch || '') : '';
  const git = g && g.ok ? (br.length > 40 || /[#|]/.test(br) ? hash(br) : br) + '|' + g.files + '|' + g.ahead : '';
  const pr = g && g.ok && g.pr ? g.pr.n + '|' + (g.pr.review || '') + '|' + (g.pr.checks === 'failing' ? 'F' : '-') : '';
  return last + '|' + dot + '#' + git + (pr ? '#' + pr : '');
}

/** True while a marked-done row should stay hidden: the chat part is unchanged, and the git part and the pull request part too whenever each is known now and was known then. */
export function doneHidden(stored: string | undefined, dot: string, last: number, g?: any): boolean {
  if (typeof stored !== 'string') { return false; }
  const was = stored.split('#'), is = fingerprint(dot, last, g).split('#');
  if (was.length < 2 || was[0] !== is[0]) { return false; }
  for (let k = 1; k < 3; k++) { if (was[k] && is[k] && was[k] !== is[k]) { return false; } }
  return true;
}

/** The marked-done list at its cap: marks of chats no longer listed go first (oldest first), then the oldest of the rest. listed empty means the list is unknown, so nothing is judged stale. */
export function capDone(list: Array<[string, string]>, listed: Set<string>, max: number): Array<[string, string]> {
  let extra = list.length - max;
  const kept = extra > 0 && listed.size ? list.filter(([k]) => listed.has(k) || extra-- <= 0) : list;
  return kept.slice(-max);
}

/** True when every word of the query appears (any case) in the row's text; an empty query matches everything. */
export function filterMatch(hay: string, q: string): boolean {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  const h = String(hay || '').toLowerCase();
  for (const w of words) { if (h.indexOf(w) < 0) { return false; } }
  return true;
}

/** State filters (f: pr, fail, dirty, push): a row passes when it meets every one that is on. A row whose git state is unknown fails them. */
export function flagPass(g: any, f: any): boolean {
  if (!f || !(f.pr || f.fail || f.dirty || f.push)) { return true; }
  if (!g || !g.ok) { return false; }
  if (f.pr && !g.pr) { return false; }
  if (f.fail && !(g.pr && g.pr.checks === 'failing')) { return false; }
  if (f.dirty && !(g.files > 0)) { return false; }
  if (f.push && !(g.ahead > 0)) { return false; }
  return true;
}

/**
 * Markdown summary of the open items (band, title, project, branch, state, files, ahead, pr, wt, ready, locked per item).
 * Titles and names are cleaned: control characters and line breaks become spaces, links and long key-like strings are replaced, markdown characters escaped. No links are ever included.
 */
export function summaryOf(items: any[], days: number): { text: string; n: number } {
  const clean = (s: any): string => String(s == null ? '' : s).replace(/[\u202a-\u202e\u2066-\u2069]/g, '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/https?:\/\/\S+/gi, '[link]').replace(/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, '[redacted]').replace(/[A-Za-z0-9_\-]{32,}/g, '[redacted]').replace(/[A-Za-z0-9+\/=_-]{20,}/g, (t: string) => (/[+\/=]/.test(t) && /[A-Z]/.test(t) && /[a-z]/.test(t) && /[0-9]/.test(t) ? '[redacted]' : t)).replace(/\s+/g, ' ').trim().slice(0, 120).replace(/([\\`*_{}\[\]<>|#~])/g, '\\$1');
  const order = ['needs', 'finish', 'waiting', 'tidy'];
  const labels: { [k: string]: string } = { needs: 'Needs you', finish: 'To finish', waiting: 'Waiting on others', tidy: 'Ready to tidy' };
  const open = items.filter((x) => order.indexOf(x.band) >= 0);
  const out: string[] = ['# Open work: ' + countWord(open.length, 'item'), '', 'Sessions from the last ' + countWord(days, 'day') + ', and worktrees without a session.', ''];
  out.push(order.map((b) => labels[b] + ' ' + open.filter((x) => x.band === b).length).join(', ') + '.');
  for (const b of order) {
    const list = open.filter((x) => x.band === b);
    if (!list.length) { continue; }
    out.push('', '## ' + labels[b] + ' (' + list.length + ')');
    for (const x of list) {
      const where = [clean(x.project), clean(x.branch)].filter(Boolean).join(', ');
      const facts: string[] = [];
      if (x.prOnly) { facts.push('pull request branch, no worktree'); }
      else if (x.wt) { facts.push(x.locked ? 'worktree, locked' : x.ready ? 'worktree, ready to remove' : 'worktree'); }
      if (x.state) { facts.push(clean(x.state)); }
      if (x.files > 0) { facts.push(countWord(x.files, 'uncommitted file')); }
      if (x.ahead > 0) { facts.push(countWord(x.ahead, 'unpushed commit')); }
      if (x.pr) { facts.push('PR #' + Number(x.pr.n) + (x.pr.draft ? ' draft' : '') + (x.pr.review ? ' ' + clean(x.pr.review) : '') + (x.pr.checks && x.pr.checks !== 'unknown' && x.pr.checks !== 'none' ? ', checks ' + clean(x.pr.checks) : '')); }
      out.push('- **' + clean(x.title || 'Untitled') + '**' + (where ? ' (' + where + ')' : '') + (facts.length ? ': ' + facts.join('; ') : ''));
    }
  }
  if (!open.length) { out.push('', 'Nothing is open.'); }
  return { text: out.join('\n') + '\n', n: open.length };
}

/**
 * The GitHub connection indicator of the top bar from what the page knows: the lookup setting (on), the `gh auth status` answer (gh: st ok, missing, unauth or error, with reason),
 * the per-repository pull request states (st queued, checking, ok, unavailable; reason; at, the time of the last good answer) and the clock (now).
 * Returns kind (off, missing, unauth, limit, error, partial, wait, ok), cls (off, ok, warn, bad), short text, tooltip with the next step, and click (setting or refresh).
 * Repositories that are simply not on GitHub are neither failures nor counted as checked.
 */
export function ghStatus(i: { on: boolean; gh?: { st: string; reason?: string } | null; repos: Array<{ st: string; reason?: string; at?: number }>; now: number }): { kind: string; cls: string; text: string; tip: string; click: string } {
  const out = (kind: string, cls: string, text: string, tip: string, click: string) => ({ kind, cls, text, tip, click });
  const L = L_STATUS;
  const age = (ms: number): string => { const s = Math.max(0, Math.floor(ms / 1000)); return s < 10 ? L.justNow : s < 60 ? msgFill(L.secondsAgo, s) : s < 3600 ? msgFill(L.minutesAgo, Math.floor(s / 60)) : msgFill(L.hoursAgo, Math.floor(s / 3600)); };
  if (!i.on) { return out('off', 'off', L.ghOff, L.ghOffTip, 'setting'); }
  const g = i.gh, rs = i.repos || [];
  const failed = rs.filter((r) => r.st === 'unavailable' && r.reason !== 'not a GitHub repository');
  const why = (re: RegExp): boolean => (g ? re.test(String(g.reason || '')) && g.st !== 'ok' : false) || failed.some((r) => re.test(String(r.reason || '')));
  // The patterns below match the English reason codes; only what is shown is translated.
  if ((g && g.st === 'missing') || why(/gh not installed/)) { return out('missing', 'bad', L.ghMissing, L.ghMissingTip, 'refresh'); }
  if ((g && g.st === 'unauth') || why(/not signed in/)) { return out('unauth', 'bad', L.ghUnauth, L.ghUnauthTip, 'refresh'); }
  if (why(/rate limit/)) { return out('limit', 'warn', L.ghLimit, L.ghLimitTip, 'refresh'); }
  if (g && g.st === 'error') { return out('error', 'warn', L.ghError, msgFill(L.ghErrorTip, msgKnown(g.reason || 'unknown reason')), 'refresh'); }
  const ok = rs.filter((r) => r.st === 'ok'), pending = rs.filter((r) => r.st === 'queued' || r.st === 'checking');
  if (failed.length) {
    const reasons = failed.map((r) => msgKnown(r.reason || 'unknown reason')).filter((x, k, a) => a.indexOf(x) === k).slice(0, 3).join('; ');
    const all = !ok.length && !pending.length;
    return out(all ? 'error' : 'partial', all ? 'bad' : 'warn', all ? L.ghFailed : L.ghPartial, msgPlural(rs.length, L.ghFailedTipOne, L.ghFailedTipMany, failed.length, reasons), 'refresh');
  }
  if (!ok.length) { return out('wait', 'off', L.ghChecking, L.ghCheckingTip, 'refresh'); }
  const at = ok.reduce((m, r) => Math.max(m, r.at || 0), 0);
  // "Checked N repositories", then the optional last-lookup and still-checking additions, each a whole template.
  let done = msgPlural(ok.length, L.ghCheckedOne, L.ghCheckedMany);
  if (at) { done = msgFill(L.ghLastLookup, done, age(i.now - at)); }
  if (pending.length) { done = msgFill(L.ghStillChecking, done, pending.length); }
  return out('ok', 'ok', L.ghOk, msgFill(L.ghOkTip, done), 'refresh');
}

/** Page source of one label constant, read from the page's translated table, e.g. const BAND_LABEL={needs:L_STATUS.bandNeeds,...}. */
const labelSrc = (name: string, keys: { [k: string]: string }): string => 'const ' + name + '={' + Object.entries(keys).map(([k, v]) => k + ':L_STATUS.' + v).join(',') + '};';

/** Source of the functions and constants above, for the page script (pageStrings must come first: it declares L_STATUS). */
export const WORK_MODEL_SRC = [bandOf, countWord, workVerdict, workHeadline, nextStep, rowCmp, bandRows, wtReady, fingerprint, doneHidden, filterMatch, flagPass, summaryOf, ghStatus].map((f) => f.toString()).join('\n')
  + '\nconst BAND_ORDER=' + JSON.stringify(BAND_ORDER) + ';' + labelSrc('BAND_LABEL', BAND_LABEL_KEYS) + labelSrc('BAND_CHIP', BAND_CHIP_KEYS) + labelSrc('GROUP_LABEL', GROUP_LABEL_KEYS) + '\n';
