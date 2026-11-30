# UX: interface text that cannot be translated

**Status: Fixed**

Created: 2026-11-30
Verified against source: 2026-11-30
Area: Extension UI
Severity: Medium
Follow-up of: `plans/history/2026.11/2026.11.30/pkg_translation_not_wired.md`

No locales are translated. Batches 0-6 are done: interface text reaches `vscode.l10n.t`, directly or through a table. `src/` has no subfolders.

## Current state

- Manifest: `package.json` uses `%key%`; `package.nls.json` holds 71 strings.
- Runtime: `l10n/bundle.l10n.json` holds 1474 strings. No `package.nls.<tag>.json` or `bundle.l10n.<tag>.json` exists.
- Checks: 31 of 31 `scripts/checks/check_*.js` pass, including `check_l10n.js` and `check_l10n_extract.js`; `check_publish_links.py` passes.
- Scan (`plans/history/2026.11/2026.11.30/l10n_unlocalized_string_scan.md`): 604 candidates, 0 untranslated, 379 intentionally English, 225 false positive. Its limits apply; verdicts are line-keyed rules, not each read.
- Not run in VS Code. No locale file exists, so no translated screen has been seen.

## Closing batch

- The sidebar passes `tr: hostTr` to `ChatWork`.
- Digest card size-cap part names, the editor tab of an untitled web session, and the three internal fault messages (`index not ready`, `invalid digest state`, `invalid session id`) are translated at display.
- The digest card reads `left open` for the stored part name `open`, which shares its English with the pull request state.

## Still English, by decision

- Generated documents, clipboard text and shell commands: hand-over note, session and web exports, digest Markdown, search results document, Decisions timeline, clean-up prompt, status summary, Claude Config Markdown.
- OutputChannel, log lines, Show Diagnostics.
- AI prompts, text read by Claude, matched transcript data, brand names, `git` and search syntax.
- Activity browser server response bodies `Failed` and `Not found`.
- Text that comes from git, `gh`, the OS or the JavaScript engine.

## Rulings

- Generated documents are English only, including the Decisions timeline.
- Key names in the status page shortcut list stay English.
- No pseudo-locale feature.

Must not be translated:

- Prompts and text read by Claude: `digestAi.ts`, the clean-up prompt (`workCleanup.ts`), `claudeConfigMd.ts`, auto-title and title-generation prompts, `resources/keep_warm.js`.
- Parsed or matched data: transcript tool names, git and `gh` output (`wipParse.ts`), `autoTitle.ts` keywords, digest export file names and `INDEX_NAME`.
- Identifiers: setting keys, command and view ids, message `type` values, `data-*` values, state and status keys, keyboard key names, `Saropa Chats`.

## Conventions for adding text

### API

| Item | Where | Use |
|---|---|---|
| `Tr = (s, ...args) => string` | `l10nTable.ts` | Translator parameter, default `fillPlain` |
| `hostTr` | `l10nHost.ts` | The host translator. Literals in vscode files use `vscode.l10n.t` directly |
| `msgFill(s, ...a)`, `msgPlural(n, one, many, ...a)` | `l10nTable.ts`; page globals | `{0}` fill; whole singular and plural strings |
| `localize(T, tr)`, `localizeHtml(T, tr)` | `l10nTable.ts` (host) | Translated table; the HTML form escapes `& < > "` |
| `knownMessage(msg, tr)` / `msgKnown(msg)` | `pageStrings.ts` / page | Translate an English error or reason where it is shown |
| `L_<X>`, `EN_<X>` | page globals | Translated and English table |

| Module | Tables (page suffix; pages) |
|---|---|
| `stringsCommands.ts` | `COMMAND_STRINGS` (host only) |
| `stringsSidebar.ts` | `SIDEBAR_STRINGS` (`SIDEBAR`; sidebar), `SHARED_STRINGS` (`SHARED`; sidebar, status), `NOTE_STRINGS`, `HINT_STRINGS` |
| `stringsStatus.ts` | `STATUS_STRINGS` (`STATUS`; status), `STATUS_REASON_STRINGS` (`REASON`; status, sidebar) |
| `stringsPanels.ts` | `ACTIVITY_STRINGS` (`ACT`), `OPTIONS_STRINGS` (`OPT`), `CONFIG_STRINGS` (`CFG`) |
| `stringsErrors.ts` | `ERROR_STRINGS` (`ERR`; sidebar, status), `EDITOR_STRINGS` (host only) |

A `strings*.ts` module exports only `const NAME_STRINGS` tables of strings. The extractor discovers them: no edit to `l10n_extract.js`, `pageStrings.ts` or another batch's file. More tables or modules may be added; only a new page global needs `pageStrings.ts`.

Builders that take `tr`, already wired to `hostTr`: `html`, `openWorkHtml`, `optionsHtml`, `buildFormHtml`, `controlHtml`, `configHtml`, `activityHtml`, `browserPage`, `activitySection`, `actHtml`, `actScript`, `diagramSvg`, `pillsHtml`, `captionHtml`. `ACT_HTML` is `actHtml()` in English, for the checks.

### Example

```ts
// stringsSidebar.ts
export const SIDEBAR_STRINGS = { search: 'Search', fileOne: '{0} file', fileMany: '{0} files' } as const;

// Static HTML, built on the host
const t = localizeHtml(SIDEBAR_STRINGS, tr);
return `<input placeholder="${t.search}">`;

// Page script (String.raw): L_ values are not escaped, so esc() them in HTML
h += '<span>' + esc(msgPlural(n, L_SIDEBAR.fileOne, L_SIDEBAR.fileMany)) + '</span>';

// Pure module, host only
export const label = (n: number, tr: Tr = fillPlain): string =>
  msgPlural(n, tr(SIDEBAR_STRINGS.fileOne), tr(SIDEBAR_STRINGS.fileMany));
```

Functions copied into a page with `.toString()` (`group.ts`, `workModel.ts`, `status.ts`) must not reference an import. Declare module-local, non-exported aliases with the page global's name:

```ts
import { msgPlural as hostPlural } from './l10nTable';
import { STATUS_STRINGS } from './stringsStatus';
const msgPlural = hostPlural;                            // the page declares its own msgPlural
const L_STATUS: Record<keyof typeof STATUS_STRINGS, string> = STATUS_STRINGS; // English in Node, translated in the page
export function countWord(n: number, t = L_STATUS): string { return msgPlural(n, t.fileOne, t.fileMany); }
```

A host caller that needs translated output passes `localize(STATUS_STRINGS, hostTr)` as `t`.

### Rules

- Pass only table entries to `tr()` / `hostTr()`, and only a bundled table, named outright, to `localize` / `localizeHtml`. The extractor rejects literals there.
- `localizeHtml` values must sit in element text or double-quoted attributes. Escape arguments filled into them. Page `L_` values need `esc()` for `innerHTML`, not for `textContent`.
- A trailing default parameter receives the index under `.map(fn)`: use `.map((x) => fn(x))`.
- Generated documents and clipboard text stay English: use `EN_<X>`, and pass `EN_SHARED` / `EN_STATUS` to shared functions called from them (`summaryOf`).
- Errors and reasons: keep throwing and comparing English; add the text to `ERROR_STRINGS` or `STATUS_REASON_STRINGS` and wrap the display site in `knownMessage` / `msgKnown`. A pattern needs distinctive fixed text, or it captures unrelated messages.
- The host posts `'No matches'` and any text a page compares in English; the page translates at display.
- Checks that run a script fragment alone need `pageStrings(page)` prefixed once the fragment reads `L_` globals or `msg*` helpers.
- After adding or rewording text, run `npm run l10n:extract`; `check_l10n.js` fails on a stale bundle.

## Finish Report (2026-11-30)

### What was wrong

- Interface text was written as literals that never reached `vscode.l10n.t`, so no locale file could translate it.
- The Decisions timeline, a generated document, took its text from the display language.
- `drawPills()` in `src/activityHtml.ts` read `key`, which it never declared. Building the first background-task pill threw a `ReferenceError`, so no pill was shown.

### What changed

- Interface text reaches `vscode.l10n.t` directly or through the `src/strings*.ts` tables (batches 0-6 and the closing batch above).
- `src/digestTimeline.ts` holds one English text set (`TIMELINE_TEXT`) and `timelineDoc` accepts no other. The translator of the timeline in `src/digestRun.ts` is removed. The project pick, tab title and messages stay translated.
- `drawPills()` loops over the map entries, which declares the chat key.
- `scripts/checks/check_digest.js` runs the timeline command under a translating `vscode` stand-in: pick, title and messages translated, document English.
- `scripts/checks/check_activity_page.js` draws background-task pills from hand-made templates. With the old loop it fails with `ReferenceError: key is not defined`.
- The other generated documents and copied texts (digest Markdown and index, hand-over note, session and web exports, status summary, search results document, clean-up prompt, Claude Config Markdown) were read in source and already take English only. No change.
- `CHANGELOG.md` records the timeline and pill changes under Unreleased.

### Rulings

- Generated documents are English only.
- Shortcut key names on the status page stay English.
- No pseudo-locale feature.

### Verification

- `npm run l10n:extract`: 1474 strings; it compiles first.
- 31 of 31 `scripts/checks/check_*.js` pass; `check_publish_links.py` passes.

### Unverified

- Nothing was run in VS Code.
- No real locale file exists, so no translated screen has been seen.
- The hostile-translation check covers only the paths the page checks drive.
- Placeholder parity between a locale file and the English source is checked with a regular expression.
- The two messages `src/worker.ts` throws have no behavior test.
- A one-word reason inside a message stays English.
- The English state of the other generated documents rests on reading the source, not on a test under a translator.
- The scan document's counts, tables and line numbers were not regenerated after the timeline and pill changes.
