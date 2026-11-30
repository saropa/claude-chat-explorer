/**
 * Translation helpers for modules that cannot (or must not) import vscode: pure formatters, HTML page builders and the
 * functions copied into page scripts. English text lives in the tables of the strings*.ts modules; a translator turns a
 * table into the display language. No imports, on purpose: msgFill, msgPlural and msgMatch are also copied into the page
 * scripts as source (see pageStrings.ts), so each may call nothing but the others.
 */

/** A translator: one English source string plus its {0}-style arguments. The host's is hostTr (l10nHost.ts). */
export type Tr = (s: string, ...args: Array<string | number>) => string;

/** A table of English strings (or the same table after translation). */
export type Table = Readonly<Record<string, string>>;

/** Fills {0}, {1} placeholders in order and changes no wording. A placeholder with no argument stays, for a later fill. */
export function msgFill(s: string, ...args: Array<string | number>): string {
  // The function form of replace keeps "$&" and friends inside an argument (file names, titles) literal.
  return s.replace(/\{(\d+)\}/g, (m, k) => (args[Number(k)] === undefined ? m : String(args[Number(k)])));
}

/**
 * Picks the whole singular or plural string and fills {0} with the count. Both are complete sentences, so a language can
 * inflect them; gluing "s" onto a noun cannot be translated. Further arguments fill {1}, {2}, ...
 */
export function msgPlural(n: number, one: string, many: string, ...args: Array<string | number>): string {
  return msgFill(n === 1 ? one : many, n, ...args);
}

/**
 * Translates an English message that was already built elsewhere (an Error message or reason code from a module that
 * cannot translate). `pairs` holds [English, translated]. An exact match wins; otherwise an English entry with
 * placeholders is matched as a pattern and its captured values are placed into the translation. Anything unknown (git or
 * OS error text) is returned unchanged, so nothing is ever lost.
 */
export function msgMatch(message: string, pairs: ReadonlyArray<ReadonlyArray<string>>): string {
  // A missing or non-text reason has nothing to match; the caller's own fallback applies.
  if (typeof message !== 'string' || !message) { return message; }
  // Exact entries first: a pattern must never take a message that has its own entry.
  for (const p of pairs) { if (p[0] === message) { return p[1]; } }
  // The entry with the most fixed text is tried first, so a specific pattern beats a general one.
  const fixed = (s: string): number => s.replace(/\{\d+\}/g, '').replace(/\s/g, '').length;
  const patterns = pairs.filter((p) => /\{\d+\}/.test(p[0]) && fixed(p[0]) >= 3).sort((a, b) => fixed(b[0]) - fixed(a[0]));
  // A captured value that is itself a whole known message (the reason in "Could not read git state: {0}") is translated
  // too, or it would stay English inside a translated sentence. Only values with a space: a one-word entry such as
  // "error" can also be a branch or folder name, which must never be translated.
  const inner = (v: string): string => { if (/\s/.test(v)) { for (const p of pairs) { if (p[0] === v) { return p[1]; } } } return v; };
  // Bug fix: a subagent note "subagent {0} ran in {1}" whose {0} holds a description such as "(check what hooks
  // created)" also matched "subagent {0} created {1}", tried first for its longer fixed text, and the translation showed
  // the wrong sentence with the description cut in two. Such a wrong parse leaves a bracket open in a captured value, so a
  // parse whose values are all balanced wins; the first parse is kept only when none is balanced.
  const balanced = (v: string): boolean => { let depth = 0; for (const c of v) { if (c === '(') { depth++; } else if (c === ')' && --depth < 0) { return false; } } return depth === 0; };
  let fallback: string | undefined;
  for (const p of patterns) {
    const order: number[] = [];
    // split with a capture group alternates fixed text (even positions) and placeholder numbers (odd positions).
    const source = p[0].split(/\{(\d+)\}/).map((part, i) => {
      if (i % 2) { order.push(Number(part)); return '([\\s\\S]*?)'; }
      return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }).join('');
    const hit = new RegExp('^' + source + '$').exec(message);
    if (!hit) { continue; }
    // Captures are placed by placeholder number, so a translation may reorder them.
    const text = p[1].replace(/\{(\d+)\}/g, (m, k) => { const at = order.indexOf(Number(k)); return at < 0 ? m : inner(hit[at + 1]); });
    if (hit.slice(1).every(balanced)) { return text; }
    // Unbalanced: keep the first such parse in case no pattern parses cleanly (a cut description with one bracket).
    if (fallback === undefined) { fallback = text; }
  }
  return fallback === undefined ? message : fallback;
}

/** Plain-English translator, the default everywhere: output without a translator reads exactly as the English source. */
export const fillPlain: Tr = msgFill;

/** The table with every entry passed through `tr` (no arguments, so placeholders stay for msgFill at the point of use). */
export function localize<T extends Table>(table: T, tr: Tr = fillPlain): { [K in keyof T]: string } {
  return Object.fromEntries(Object.entries(table).map(([k, v]) => [k, tr(v)])) as { [K in keyof T]: string };
}

/**
 * localize() for static HTML: each value is escaped for element text and double-quoted attributes, so a translation with
 * quotes or "<" cannot break the markup. The apostrophe is left alone (English output stays byte for byte the same), so
 * attributes that hold these values must be double-quoted. Do not use it for script text or for textContent.
 */
export function localizeHtml<T extends Table>(table: T, tr: Tr = fillPlain): { [K in keyof T]: string } {
  const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
  return Object.fromEntries(Object.entries(table).map(([k, v]) => [k, esc(tr(v))])) as { [K in keyof T]: string };
}
