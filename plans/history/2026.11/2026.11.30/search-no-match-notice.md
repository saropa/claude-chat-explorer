# Search no-match notice

In the Session Manager sidebar, the no-match notice repeated the search term, so a long query wrapped over several lines. Nothing separated the notice from the session rows listed under it, so those rows could be read as matches.

## Finish Report (2026-11-30)

### What changed

Commit `aaf8da4`:

- The notice reads "No matches" and does not repeat the search term. It is bold, with a bottom rule that uses `--vscode-widget-border` and falls back to `--vscode-descriptionForeground`.
- When session rows follow the notice, they are captioned "Sessions below are not search results". No caption is shown when no rows follow.
- The string key `noMatchesFor` is replaced by `noMatches`, and `noMatchesList` is added.

Added after that commit:

- A visually hidden live region, `#nmlive` (`role="status"`, `aria-live="polite"`, `aria-atomic="true"`), is part of the static page. "No matches" is written to it when the no-match state starts, and it is emptied when the state ends. Repaints write nothing. While a query is being typed or searched the previous state is held, so further typing that still finds nothing is not announced again. The caption is not announced.
- `#status` is not used for the announcement: every render rewrites it, and it also carries the status filter note.
- The bottom rule uses `--vscode-contrastBorder` first, then `--vscode-widget-border`, then `--vscode-descriptionForeground`.
- No change was made for narrow sidebars. The notice and the caption are plain blocks that inherit `overflow-wrap:anywhere` from `#res`.
- `scripts/checks/check_webview.js` asserts the bottom rule with that token chain, the live region, and the sequence of writes to it.

### Files

- `src/webviewRender.ts`
- `src/webview.ts`
- `src/webviewCss.ts`
- `src/stringsSidebar.ts`
- `l10n/bundle.l10n.json`
- `scripts/checks/check_webview.js`
- `CHANGELOG.md`

### Why rows still list under the notice

The session list stays under a no-match notice by design: it allows a session to be opened without clearing the search. The caption identifies those rows as something other than matches.

### Tests

Run on a clean export of commit `aaf8da4`:

| Command | Result |
| --- | --- |
| `tsc -p .` | passed |
| `node scripts/checks/check_webview.js` | passed, and passed again with the added assertion |
| `node scripts/checks/check_l10n.js` | passed (1473 bundle strings, 71 manifest strings, 0 locale files) |
| `node scripts/checks/check_l10n_extract.js` | passed |
| `node scripts/checks/check_header.js` | passed |
| `node scripts/checks/check_ring.js` | passed |
| `node scripts/checks/check_dots.js` | passed |
| `node scripts/checks/check_activity.js` | passed |
| `node scripts/checks/check_browser.js` | passed |
| `node scripts/checks/check_manifest.js` | passed |

The checks added after commit `aaf8da4`, run on the working tree:

| Case | Result |
| --- | --- |
| New assertions against the sources without the live region and contrast border | failed: the six live region assertions and the bottom rule assertion |
| Bottom rule assertion against a stylesheet without the rule | failed, as expected |
| `tsc -p .` and `node scripts/checks/check_webview.js` with the change | passed |

On a clean export of the tree holding these additions, `tsc -p .` and the `check_webview`, `check_l10n`, `check_l10n_extract`, `check_l10n_hostile`, `check_header`, `check_ring`, `check_dots`, `check_activity`, `check_activity_page`, `check_browser`, `check_manifest` and `check_changelog_links` scripts passed.

### Not verified

- The appearance has not been checked in a running VS Code window, including light, dark and high-contrast themes and a narrow sidebar.
- Screen reader behavior has not been tested with a screen reader. The checks cover the markup and the writes to the live region only.
