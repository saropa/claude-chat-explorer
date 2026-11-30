# BUG: sidebar Activity diagram did not scale with its section

The sidebar Activity diagram was capped at 300px wide, so it did not fill a wider sidebar. It also did not grow or shrink with the section height chosen with the splitter.

**Status: Fixed** (commit `4b91a14`)

## Finish Report (2026-11-30)

### Changes

- `src/activityHtml.ts`: new `SECTION_CSS`, appended to the section CSS only. The section is a flex column, the diagram takes the full width and the 300px cap is removed, the pill and caption rows keep their own height, and the diagram has an 80px minimum height. At natural height the diagram is capped at half the window height.
- `src/webviewActivity.ts`: the `#act.sized #actd` rule gives the diagram host the chosen height and sets `--dg-basis` and `--dg-max`, so the diagram takes the height the other rows leave.
- `CHANGELOG.md`: one line.
- `scripts/checks/check_activity_size.js` (new): asserts that the sizing rules are in the section CSS and absent from the browser view and the standalone page, and that the page CSS carries the `#act.sized #actd` rule.

The browser view is unchanged.

### Verification

- Existing checks: no assertion in `scripts/checks/` refers to the changed rules or the removed cap.
- Committed snapshot, in a separate git worktree of `4b91a14`: `npm run compile` passed; `check_activity.js`, `check_activity_page.js`, `check_l10n_extract.js`, `check_browser.js` and `check_webview.js` passed.
- `check_activity_size.js` passed against the compiled output of that snapshot.
- Rendering: headless Chrome at widths from 250px to 700px, with stand-in theme colors.
- The owner approved the commit.

### Limits

- The diagram keeps its proportions, so a section that is not square has spare space on one axis.
- Light and high-contrast themes were not checked.
- `check_activity_size.js` reads CSS text and does not lay out the page.
- `check_activity_size.js` is not part of `vscode:prepublish`; it runs with `node scripts/checks/check_activity_size.js` after a compile.
