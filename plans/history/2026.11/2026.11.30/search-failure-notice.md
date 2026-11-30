# Search failure notice

A sidebar search that failed in the worker posted `searched: 'Search failed'`, which the page ignored, so the ordinary session list appeared with no failure message and nothing was announced to screen readers. A timed-out search showed only the error banner over an empty list, also unannounced.

## Changes

- `src/searchStatus.ts` (new): the status codes `noMatches`, `failed` and `timedOut`, defined once for the host and injected into the page script.
- `src/extension.ts`: worker errors (including a worker crash or an unavailable worker) and timeouts both post `type: 'results'` with a status code, and save it, so a rebuilt panel shows the failure instead of the previous search's results.
- `src/webviewRender.ts`: failures use the `.nm` notice style, the "Sessions below are not search results" caption and the `#nmlive` region. The notice no longer waits for the session rows. This also applies to "No matches".
- `src/webviewJs.ts`: Enter on a failed search lets a repeated failure be announced again; typing, repaints and option changes do not. A host-wide error that follows a failure keeps the notice and the session list under the error banner.
- `src/stringsSidebar.ts`: `searchFailed: 'Search failed'` (existing bundle key). A timeout shows the existing "Search timed out: simplify the pattern".
- Behavior change: a timeout now shows the notice in place of the red error banner and red search box.
- Unchanged: invalid-query errors still use the error banner. The claude.ai web session list has no search and does not reach this path.
- `scripts/checks/check_webview.js`: assertions for the above; 9 of them fail against the previous commit.
- `CHANGELOG.md`: entry under Unreleased, Fixed.

## Unverified

- Not run in a live VS Code window or with a screen reader; checks use the stub DOM.
- The host side is checked by a source pattern, not by running the extension.
- The `#err` banner has no live region, so invalid-query and worker-stopped banners remain unannounced.
