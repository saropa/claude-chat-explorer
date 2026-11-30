/** How a chat touched the files of a file: or edited: search, and the file-only score. */
import { pathHas } from './match';
import { Chat, Compiled, Touched } from './types';

export type Touch = 'edited' | 'read' | 'mentioned';
// A mention-only chat ranks with the read-only ones: neither changed the file.
const OFFSET: { [k in Touch]: number } = { edited: 2e13, read: 1e13, mentioned: 1e13 };

/**
 * Every path of the chat and its matched subagents that the file:/edited: tokens match, grouped by what was done to it;
 * undefined without such tokens. A path edited in any of the chats counts as edited only. "edited" covers the write
 * tools too (the parser records one flag for both) and "read" covers searches (Glob, Grep). A token that no file tool
 * call matches got its hit from message text or a command, so it sets mentioned rather than passing as a read.
 */
export function touchedOf(chats: Chat[], c: Compiled): Touched | undefined {
  const vals = c.tokens.filter((t) => t.kind === 'file' || t.kind === 'edited').map((t) => t.value);
  if (!vals.length) { return undefined; }
  const paths = new Map<string, boolean>(), found = new Set<string>();
  for (const x of chats) {
    for (const f of x.files) {
      const hits = vals.filter((v) => pathHas(f.path, v));
      if (!hits.length) { continue; }
      hits.forEach((v) => found.add(v));
      paths.set(f.path, f.edited || paths.get(f.path) === true);
    }
  }
  const of = (edited: boolean) => [...paths].filter(([, e]) => e === edited).map(([p]) => p);
  return { edited: of(true), read: of(false), mentioned: vals.some((v) => !found.has(v)) };
}

/** The strongest kind present, which picks the row icon: edited over read over mentioned. */
export const touchKind = (t: Touched): Touch => (t.edited.length ? 'edited' : t.read.length ? 'read' : 'mentioned');

/** True for a query made only of file: tokens (no words, no other tokens). */
export const isFileOnly = (c: Compiled): boolean => !c.terms.length && c.tokens.length > 0 && c.tokens.every((t) => t.kind === 'file');

/** Score that sorts edited chats first, then the rest, each newest first. */
export const fileOnlyScore = (t: Touch, last: number): number => OFFSET[t] + last;

/** Result fields for a file search: the icon kind, the paths for its tooltip, and the ordering score when the query is file-only. */
export function touchFields(chats: Chat[], c: Compiled, last: number): { touch?: Touch; touched?: Touched; score?: number } {
  const touched = touchedOf(chats, c);
  if (!touched) { return {}; }
  const touch = touchKind(touched);
  return isFileOnly(c) ? { touch, touched, score: fileOnlyScore(touch, last) } : { touch, touched };
}
