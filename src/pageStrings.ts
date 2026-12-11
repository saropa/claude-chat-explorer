/**
 * Which string tables each webview page gets, as script source, and the translation of known error/reason messages.
 * Page scripts are text, so they cannot call vscode.l10n: the host translates the tables while building the page and the
 * builder places this source at the start of the page's first script. Adding a string to a table needs no change here.
 * No vscode import.
 */
import { fillPlain, localize, msgFill, msgMatch, msgPlural, Table, Tr } from './l10nTable';
import { BG_TASK_STRINGS } from './stringsBgTasks';
import { ERROR_STRINGS } from './stringsErrors';
import { ACTIVITY_STRINGS, CONFIG_STRINGS, OPTIONS_STRINGS } from './stringsPanels';
import { HINT_STRINGS, NOTE_STRINGS, SHARED_STRINGS, SIDEBAR_STRINGS } from './stringsSidebar';
import { STATUS_REASON_STRINGS, STATUS_STRINGS } from './stringsStatus';

// Page global suffix -> table. The page sees L_<name> (translated) and EN_<name> (English, for copied documents).
const TABLES: Record<string, Table> = {
  SHARED: SHARED_STRINGS, SIDEBAR: SIDEBAR_STRINGS, STATUS: STATUS_STRINGS, REASON: STATUS_REASON_STRINGS,
  ACT: ACTIVITY_STRINGS, OPT: OPTIONS_STRINGS, CFG: CONFIG_STRINGS, ERR: ERROR_STRINGS,
  NOTE: NOTE_STRINGS, HINT: HINT_STRINGS, BG: BG_TASK_STRINGS,
};

// Tables whose English values are messages that arrive as data and are translated where shown.
const MESSAGE_TABLES: readonly string[] = ['ERR', 'REASON', 'HINT'];

/**
 * The pages and what each one holds. The sidebar includes ACT because the Activity section runs inside it, and REASON
 * because a card's Git section shows evidence text and review words that also feed the status page, and BG for the dead
 * background task button and row counts.
 */
export const PAGE_TABLES = {
  sidebar: ['SHARED', 'SIDEBAR', 'ACT', 'ERR', 'REASON', 'NOTE', 'HINT', 'BG'],
  status: ['SHARED', 'STATUS', 'REASON', 'ERR'],
  activity: ['ACT'],
  options: ['OPT'],
  config: ['CFG'],
  bgTasks: ['BG'],
} as const;

export type PageName = keyof typeof PAGE_TABLES;

/** JSON safe inside a <script> element: "<" is escaped so a translation holding "</script>" cannot end the block. */
const scriptJson = (v: unknown): string => JSON.stringify(v).replace(/</g, '\\u003c');

/** [English, translated] for every entry of the given tables. */
const pairsOf = (names: readonly string[], tr: Tr): string[][] => names.flatMap((n) => Object.values(TABLES[n]).map((en) => [en, tr(en)]));

/**
 * Source declared at the start of a page's script: msgFill(s, ...args), msgPlural(n, one, many), msgKnown(message) and,
 * for each table of the page, L_<name> (translated through `tr`) and EN_<name> (English).
 */
export function pageStrings(page: PageName, tr: Tr = fillPlain): string {
  const names: readonly string[] = PAGE_TABLES[page];
  const tables = names.map((n) => `const L_${n}=${scriptJson(localize(TABLES[n], tr))},EN_${n}=${scriptJson(TABLES[n])};`);
  const known = pairsOf(names.filter((n) => MESSAGE_TABLES.includes(n)), tr);
  // The helpers are the very functions the host and the checks run, copied as source, so there is one implementation.
  return [msgFill.toString(), msgPlural.toString(), msgMatch.toString(), ...tables,
    `const MSG_KNOWN=${scriptJson(known)};`, 'function msgKnown(s){return msgMatch(s,MSG_KNOWN);}', ''].join('\n');
}

/**
 * Host side of msgKnown: translates an English error or reason from ERROR_STRINGS or STATUS_REASON_STRINGS just before it
 * is shown. Unknown text comes back unchanged. Example: showErrorMessage(knownMessage(e.message, hostTr)).
 */
export function knownMessage(message: string, tr: Tr = fillPlain): string {
  return msgMatch(message, pairsOf(MESSAGE_TABLES, tr));
}
