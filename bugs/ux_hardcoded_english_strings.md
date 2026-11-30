# UX: interface text that cannot be translated

**Status: Open**

Created: 2026-11-30
Verified against source: 2026-11-30
Area: Extension UI
Severity: Medium
Follow-up of: `plans/history/2026.11/2026.11.30/pkg_translation_not_wired.md`

No locales are translated. The wiring covers the manifest and the strings that reach `vscode.l10n.t`. The text below is hard-coded English. `src/` has no subfolders.

## Current wiring

- Manifest: `package.json` uses `%key%`; `package.nls.json` holds 71 strings.
- Runtime: `"l10n": "./l10n"`; `l10n/bundle.l10n.json` holds 162 strings. No `package.nls.<tag>.json` or `bundle.l10n.<tag>.json` exists.
- `npm run l10n:extract` compiles, then `scripts/l10n_extract.js` reads literal first arguments of `l10n.t` plus the tables listed in `FORWARDERS` (`IDLE_STRINGS`, `DRIFT_STRINGS`, `DIGEST_TEXT`).
- Extractor limits: no concatenation, substituting template, object form (so no translator comments) or aliased `l10n`. Each forwarder has an exact site count. A literal passed to `tr()` is rejected.
- `check_l10n.js` (in `vscode:prepublish`): stale English bundle, manifest keys, and key/placeholder parity of any locale file. `check_l10n_extract.js` tests the tokenizer and English fallbacks. Neither detects a hard-coded string.
- `scripts/checks/check_l10n.js` warns, and packaging continues, when a locale file lacks a key of the English file or holds an extra one; VS Code shows English for a missing key. Empty text, changed placeholders and invalid JSON fail packaging.
- Webview pages: built on the host as one HTML string (`html()` in `webview.ts`, `openWorkHtml()`, `optionsHtml()`, the `claudeConfigHtml.ts` page, `activityHtml()`/`browserPage()`). Scripts are module-level `String.raw` constants. No page has a general translation helper. Existing patterns:
  - `webviewDigest.ts`: English `DIGEST_TEXT` injected as `DG_T`; the host posts a localized table (`digestText`); the page fills `{0}` with `dgF()`.
  - `activityIdle.ts` and `digestMd.ts`: pure formatter takes a translator argument; the host passes `vscode.l10n.t`.
- Static HTML needs no message passing: the builder runs on the host and can take a translator. Script text needs an injected or posted table. Only `vscode`-importing host files can call `vscode.l10n`; the worker thread and pure modules cannot.

## Counted

### Message calls: 56 hard-coded sites in 17 files

50 have a literal first argument (22 plain, 15 substituting templates, 13 concatenations), in 13 files: `openWork.ts` 15, `archiveTiny.ts` 6, `extension.ts` 4, `copyResume.ts`, `exportMdRun.ts`, `fileSessionsUi.ts`, `handoverRun.ts` and `resume.ts` 3 each, `activityBrowser.ts`, `archiveActions.ts`, `claudeConfigPanel.ts`, `editorView.ts` and `usageUi.ts` 2 each.

6 more pass English through a variable or expression: `contextWarnUi.ts:26` (text in `contextWarn.ts:40`), `diagnostics.ts:33`, `extension.ts:585`, `openWork.ts:342` (reason from `workScan.ts`), `regenTitlesRun.ts:110`, `webSessions.ts:43` (`WARNING`).

### Attribute lines

162 non-comment lines in 25 files hold a `title`, `aria-label`, `data-tip` or `placeholder` attribute whose matched value has no `$`. In 81 of them (23 files) the value contains literal words. The other 81 match string concatenation (`'+esc(x)+'`), many with English inside the expression (`'Open file '+x.p`). Neither number is a count of distinct strings.

### All hard-coded UI text, by area

Pattern count of source lines holding HTML text, attributes or prose literals (message calls included; `l10n.t` lines, comments, log lines and the generated documents below excluded). It includes some false positives and misses single lowercase words. Total: 714 lines in 75 files.

| Area | Lines | Main files |
|---|---|---|
| Project status page | 238 | `openWorkStatusJs` 62, `workModel` 59, `openWorkJs` 29, `openWorkGitJs` 25, `openWork` 19, `openWorkPrJs` 19, `openWorkHtml` 14, `openWorkViewJs` 11 |
| Reasons and evidence text feeding both pages | 50 | `workMatch` 15, `wipPrs` 11, `workScan` 10, `wipGit` 8, `chatWork` 4 |
| Sidebar: list, search, header | 142 | `webviewExpand` 28, `webviewRender` 16, `webviewTipKinds` 13, `webview` 11, `webviewRows` 11, `webviewCtx` 9 |
| Sidebar: git, account, web, Session Manager, Activity settings | 71 | `webviewGit` 38, `webviewAcct` 14, `webviewSm` 9 |
| Commands, status bar, host errors | 139 | `extension` 20, `archiveTiny` 11, `webApi` 10, `regenTitlesRun` 10, `usageUi` 8, `gitLive` 8, `stateDb` 8 |
| Options and Claude Config | 40 | `claudeConfig` 15, `optionsForm` 10, `optionsHtml` 7 |
| Activity | 34 | `activityHtml` 12, `activityMap` 10, `activityBrowser` 5 |

Inline webview script strings and HTML text are inside these rows.

### Other surfaces

| Surface | Hard-coded | Where |
|---|---|---|
| Quick picks (title, placeholder, items) | 7 calls, 4 files (2 more are localized) | `activity.ts` 1, `headerCommands.ts` 3, `regenTitlesRun.ts` 2, `usageUi.ts` 1; item text also from `headerData.ts`, `status.ts`, `activityFeed.ts` |
| Input boxes | 0 | none exist |
| Save dialog button | 1 | `exportMdRun.ts` (`Export`) |
| Progress titles | 3 calls, 4 strings | `editorView.ts:84`, `regenTitlesRun.ts:84,145` |
| Status bar items | 3 | `fileSessionsBar.ts`, `indexStatus.ts`, `usageUi.ts` (keep-warm is localized) |
| View badge tooltip, document link tooltip | 1 + 1 | `extension.ts:171`, `editorView.ts:107` |
| Panel and page titles | 4 | `OW_TITLE`, `CFG_TITLE`, `OPT_TITLE`, `<title>Activity` |
| Tree views | 0 | none exist |
| Activity texts | `activity.ts` quick pick, 6 browser page texts, live captions, pill labels, speed names | `activityBrowser.ts:39`, `activityMap.ts`, `activityHtml.ts`, `activityFeed.ts` (idle caption is localized) |
| `NOTE_TEXT` | 6 strings, injected as `DG_NOTES`; also written into digest Markdown | `digestMd.ts`, `webviewDigest.ts` |
| `BUILD_TITLE`, `TIMELINE_TITLE` | English command titles inserted into 5 localized messages | `digestMd.ts`, used in `digestRun.ts:84,85,338,391,416` |

## Missed by the first version of this doc

- Messages from variables, templates, ternaries and tables (6 sites above).
- Notification buttons: `Archive` (2), `Enable Web sessions`, `Undo`, `Copy terminal command`, `Copy address`, `Reload Window` (`extension.ts`), 3 constants in `contextWarnUi.ts`; modal `detail` text in `archiveTiny.ts`.
- Error and reason strings shown in the UI through `e.message` or `reason`: `client.ts`, `expandRun.ts`, `gitLive.ts`, `stateDb.ts`, `webApi.ts`, `keepWarmSettings.ts`, `wipPrs.ts`, `workScan.ts`, `optionsForm.ts`.
- OutputChannel text: `regenTitlesRun.ts` (preview/result lines); the `extension.ts` log channel and `Show Diagnostics` message.
- Generated documents and clipboard text: `handover.ts`, `export.ts`, `exportMd.ts`, `digestMd.ts`, `editorDoc.ts`, `claudeConfigMd.ts`, `webApi.ts` (`webMarkdown`), `workCleanup.ts`, `summaryOf` in `workModel.ts`.
- The Activity browser page, which is outside VS Code.

## Pitfalls

String comparisons that break when one side is translated:

- Buttons compared to a literal: `archiveTiny.ts:37,47` (`'Archive'`), `webSessions.ts:43` (`'Enable Web sessions'`), `openWork.ts:399` (`'Undo'`). Store the translated label in a variable and compare to it.
- Host to page: `extension.ts` posts `'No matches'`; `webviewRender.ts:73,79` compares it.
- Page internal: `openWorkJs.ts:40` (`hvT==='Copy note'`), `openWorkViewJs.ts:34` (`t==='Copy summary'`).
- `workModel.ts` states used as keys or compared: `'Dirty'`, `'Unpushed'` (`openWorkStatusJs.ts:92,169`); `check_openwork.js:51` maps `'Needs you'` and other band names to CSS classes.
- Reason strings used as keys: `UNK` and `PERM` in `openWorkPrJs.ts`, `'not a GitHub repository'` comparisons in `openWorkPrJs.ts` and `openWorkStatusJs.ts`. Produced by `wipPrs.ts`. Keep English as the code and translate at display.
- `webApi.ts:116` compares an error message to `SIGN_IN_MSG`; `webApi.ts:95` compares role `'Raw'`.

Construction:

- `workModel.ts` and `group.ts` functions are serialized with `.toString()` into the page script. They cannot close over a host import; the translator or table must be a parameter or a page global.
- Plurals are concatenated: `countWord` (`workModel.ts`, used by the status page scripts), `plur`, `plu`, `pl` and `+(n===1?'':'s')` in `webviewExpand`, `webviewSum`, `webviewLayout`, `webviewRows`, `editorDoc`, `workCleanup`, `handover`, `usageUi`, `fileSessionsBar`, `extension.ts:171`, `digestTimeline`. Replace with whole singular and plural strings with `{0}`.
- Sentences assembled from fragments (`workModel.ts`, `workMatch.ts`, `webviewGit.ts`, `openWorkStatusJs.ts`) need whole templates.
- `editorDoc.ts` hard-codes `'en-US'` number formatting.
- Translated text placed in HTML attributes or inline script needs escaping (apostrophes, quotes, `</script>`).
- Call `l10n.t` inside functions, as `keepWarm.ts` does, not in module constants.
- Identical English strings share one bundle key.

Tests:

- 16 check scripts hold 3 or more lines with quoted English phrases (pattern count); largest: `check_openwork.js`, `check_webview.js`, `check_digest.js`, `check_activity.js`, `check_activity_page.js`, `check_scan.js`. Keep English as the in-code default so rendered output without a translator is unchanged.
- `check_webview.js`, `check_ring.js`, `check_web.js`, `check_activity.js`, `check_options.js` and `check_guards.js` read `src/*.ts` text; moving literals into tables can break their patterns.

Must not be translated:

- Prompts and text read by Claude: `digestAi.ts`, the clean-up prompt (`workCleanup.ts`), `claudeConfigMd.ts`, auto-title and title-generation prompts, `resources/keep_warm.js`.
- Parsed or matched data: transcript tool names, git and `gh` output (`wipParse.ts`), `autoTitle.ts` keywords, digest export file names and `INDEX_NAME`.
- Identifiers: setting keys, command and view ids, message `type` values, `data-*` values, state and status keys, keyboard key names, `Saropa Chats`.

## Implementation plan

Batch 0 runs first and alone. Batches 1 to 5 touch disjoint files and can run in parallel after it. No batch edits `l10n/bundle.l10n.json` or `CHANGELOG.md`.

0. **Plumbing.** `scripts/l10n_extract.js`, `check_l10n_extract.js`, one new table-localizing helper. Register one `*_STRINGS` table per area up front, with its forwarder, so batches only fill their own table. Choose one page pattern: host-side translator for static HTML, injected localized `const` table for script text, English default. Give page builders the translator parameter.
1. **Commands and notifications.** `extension`, `archiveTiny`, `archiveActions`, `copyResume`, `exportMdRun`, `fileSessionsUi`, `fileSessionsBar`, `handoverRun`, `resume`, `usageUi`, `usageSummary`, `indexStatus`, `editorView`, `regenTitlesRun`, `contextWarn`, `contextWarnUi`, `webSessions`, `digestRun`, `digestTimeline`. Take command titles from `extension.packageJSON` instead of `BUILD_TITLE`/`TIMELINE_TITLE` (that VS Code localizes `packageJSON` is unverified here).
2. **Sidebar page.** `webview*.ts` except `webviewActivity.ts`, `group`, `status`, `headerData`, `headerCommands`, `digestMd` (`NOTE_TEXT` on the card). Includes the page side of `'No matches'`; ship with batch 1.
3. **Project status.** `openWork*.ts`, `work*.ts`, `wip*.ts`, `chatWork`. Largest batch; do plurals and state keys first.
4. **Activity, Options, Claude Config.** `activity*.ts`, `webviewActivity`, `options*.ts`, `claudeConfig*.ts` except `claudeConfigMd`.
5. **Error and reason strings from pure modules.** `client`, `expandRun`, `gitLive`, `stateDb`, `keepWarmSettings`, `webApi`, `editorDoc`. Return codes and translate on the host or page.
6. **Close.** `npm run l10n:extract`, l10n checks, the full prepublish check chain, one CHANGELOG entry.

## Open scope decisions

- Generated documents and clipboard text (hand-over note, session and web exports, digest Markdown, status summary, search results document). Proposed: keep English, because Claude reads most of them.
- OutputChannel text and `Show Diagnostics`. Proposed: keep English (support text).
- Activity browser page and batch 5 error strings. Proposed: include.

## Done when

Every in-scope item above reaches `vscode.l10n.t` (directly or through a listed table), and `npm run l10n:extract` plus the l10n and prepublish checks pass.

## Conventions for batches 1-5

Batch 0 is done (plumbing only: every table is empty, no bundle change).

### API

| Item | Where | Use |
|---|---|---|
| `Tr = (s, ...args) => string` | `l10nTable.ts` | Translator parameter, default `fillPlain` |
| `hostTr` | `l10nHost.ts` | The host translator. Literals in vscode files use `vscode.l10n.t` directly |
| `msgFill(s, ...a)`, `msgPlural(n, one, many, ...a)` | `l10nTable.ts`; page globals | `{0}` fill; whole singular and plural strings |
| `localize(T, tr)`, `localizeHtml(T, tr)` | `l10nTable.ts` (host) | Translated table; the HTML form escapes `& < > "` |
| `knownMessage(msg, tr)` / `msgKnown(msg)` | `pageStrings.ts` / page | Translate an English error or reason where it is shown |
| `L_<X>`, `EN_<X>` | page globals | Translated and English table |

| Batch | File it owns | Tables (page suffix; pages) |
|---|---|---|
| 1 | `stringsCommands.ts` | `COMMAND_STRINGS` (host only) |
| 2 | `stringsSidebar.ts` | `SIDEBAR_STRINGS` (`SIDEBAR`; sidebar), `SHARED_STRINGS` (`SHARED`; sidebar, status) |
| 3 | `stringsStatus.ts` | `STATUS_STRINGS` (`STATUS`; status), `STATUS_REASON_STRINGS` (`REASON`; status) |
| 4 | `stringsPanels.ts` | `ACTIVITY_STRINGS` (`ACT`; activity, browser, sidebar), `OPTIONS_STRINGS` (`OPT`), `CONFIG_STRINGS` (`CFG`) |
| 5 | `stringsErrors.ts` | `ERROR_STRINGS` (`ERR`; sidebar, status), `EDITOR_STRINGS` (host only) |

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
- Errors and reasons: keep throwing and comparing English; add the text to `ERROR_STRINGS` (batch 5) or `STATUS_REASON_STRINGS` (batch 3); the batch that owns the display site wraps it in `knownMessage` / `msgKnown`. A pattern needs distinctive fixed text, or it captures unrelated messages.
- Batch 1 and 2: the host keeps posting `'No matches'` (and any text the page compares) in English; batch 2 translates at display.
- Batch 1 does not edit `digestMd.ts`: it stops importing `BUILD_TITLE` / `TIMELINE_TITLE`; batch 2 removes them if unused. Batch 2 moves `NOTE_TEXT` by adding a `NOTE_STRINGS` table and assigning `NOTE_TEXT = NOTE_STRINGS`.
- Batch 4: `browserPage` still has `lang="en"`; set it from the display language.
- Checks that run a script fragment alone (`check_ring`, `check_header`, `check_guards`, `check_activity_page`) need `pageStrings(page)` prefixed once the fragment reads `L_` globals or `msg*` helpers. `check_guards.js` covers both `POP_JS` (batch 2) and `OW_VIEW_JS` (batch 3): edit only the touched lines.
- `check_l10n.js` fails on a stale bundle until batch 6. Verify a batch with `npm run compile`, `node scripts/checks/check_l10n_extract.js` and the batch's own checks.
- Parallel batches share `out/`: use separate worktrees, or a separate `tsc --outDir` with `CCS_OUT` set to it.
