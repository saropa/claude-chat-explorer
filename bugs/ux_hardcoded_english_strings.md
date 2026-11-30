# UX: interface text that cannot be translated

**Status: Open**

Created: 2026-11-30
Area: Extension UI
Severity: Medium
Follow-up of: `plans/history/2026.11/2026.11.30/pkg_translation_not_wired.md`

No locales are translated. The wiring covers the manifest and the strings that reach `vscode.l10n.t`. The text below is hard-coded English.

## Counted (2026-11-30, `src/*.ts`)

- 50 `showInformationMessage` / `showWarningMessage` / `showErrorMessage` calls with a literal first argument, in 13 files: `openWork.ts` 15, `archiveTiny.ts` 6, `extension.ts` 4, `copyResume.ts`, `exportMdRun.ts`, `fileSessionsUi.ts`, `handoverRun.ts` and `resume.ts` 3 each, `activityBrowser.ts`, `archiveActions.ts`, `claudeConfigPanel.ts`, `editorView.ts` and `usageUi.ts` 2 each.
- 159 non-comment lines in 24 files hold a `title`, `aria-label`, `data-tip` or `placeholder` attribute with a literal value containing no `$`. This is a pattern count of lines, not of distinct strings.

## Not counted

- Other webview HTML and script text. Webview pages have no `vscode.l10n`; the host has to translate and post the text.
- Quick picks, progress titles, status bar items, panel titles, browser Activity view texts.
- Digest notes (`NOTE_TEXT`), injected untranslated.
- `BUILD_TITLE` and `TIMELINE_TITLE` (`src/digestMd.ts`) are English command titles inserted into translated messages; with `package.nls.<tag>.json` present such a message names a title the Command Palette no longer shows.

## Constraint once locale files exist

`scripts/checks/check_l10n.js` warns, and packaging continues, when a locale file lacks a key of the English file or holds an extra one; VS Code shows English for a missing key. Empty text, changed placeholders and invalid JSON fail packaging.

## Done when

Each item above reaches `vscode.l10n.t` (or a listed table), and `npm run l10n:extract` plus the l10n checks pass.
