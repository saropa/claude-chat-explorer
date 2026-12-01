# Project folder icon in session rows

The project folder name in the all-projects session list was truncated to unreadable stubs ("tr...", "li...") by a 25% max-width ellipsis. The name is now a 12px folder icon whose tooltip and aria-label carry the full folder name.

## Files changed

- `src/webviewLayout.ts`: `FOLDER_SVG`, `projectIcon(r)`, used by `rcHtml` when all-projects is checked (commit 37860da).
- `src/webviewCss.ts`: `.pj` is a fixed icon box instead of an ellipsis width (commit 37860da).
- `CHANGELOG.md`: "Updated" entry committed in 37860da.
- `scripts/checks/check_webview.js`: new assertions for the project icon.

## Review findings

- Escaping: `r.project` passes through `esc()` (escapes `& < > " '`) in both aria-label and data-tip; no defect.
- Newline in `data-tip`: same `\n` convention as `timeText`; no defect.
- Accessibility: `role="img"` with aria-label "Project folder: <name>"; SVG is `aria-hidden`; no defect.
- Theme: `var(--vscode-descriptionForeground)` and `currentColor`; no raw hex.
- l10n: the only user-facing string is `L_SIDEBAR.projectFolder`; no new strings.
- Comments: WHY comments present on the CSS rule, `FOLDER_SVG` and `projectIcon`; no additions needed.
- No code defects found; no source changes.

## Tests

- `npm run compile`: passed.
- `node scripts/checks/check_webview.js`: passed (new checks: icon rendered, escaped full name in aria-label and data-tip, no name as text, absent when all-projects is off).
- `node scripts/checks/check_l10n.js`, `check_l10n_extract.js`, `check_l10n_hostile.js`: passed.
