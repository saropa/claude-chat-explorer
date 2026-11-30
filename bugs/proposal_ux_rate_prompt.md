# PROPOSAL: "Please rate" prompt for Saropa Chats

**Status: Open**

<!-- Open → Accepted → In Progress → Closed (or Declined, with rationale in Decision) -->

Created: 2026-11-29
Type: UX improvement
Related area: Search / Export (resume)

---

## Summary

Saropa Chats has no rating prompt. Every published Saropa extension is to show the same one.

---

## Motivation

Published: yes. Marketplace: a gallery-sourced install of 1.3.0 is present on the maintainer's machine. Open VSX: `scripts/publish.py:671-673` publishes the VSIX there unless `--skip-openvsx` is passed. The live store listings were not queried.

**Current:** no rating prompt, no rating-related code or `globalState` key (grep of `src/` for `rate`, `rating`, `marketplace`, `open-vsx` finds no prompt).

---

## Trigger

**Event:** the 2nd successful resume of a chat.

**Call site:** `src/extension.ts:201-204`, `tryResume(id)`. Every resume path funnels through it (list, search results, editor view, Open Work, usage, context warner, Activity). Count only when `openChat` (`src/resume.ts:11`) resolves `true`; a rejected id or a missing agent extension does not count.

---

## Required behavior

Reference implementation: `D:\src\saropa_lints\extension\src\ratePrompt.ts` (called from `extension\src\extension.ts:1014`). Copy the flow, with the wording below (newer than the reference's) and the in-flight guard (missing from the reference).

**Message** (one localized string; the two URLs are passed as `{url}` and `{issuesUrl}`-style parameters so translators cannot alter them):

> Finding Saropa Chats helpful? A quick rating or review helps other developers find it, and it really motivates the people building it. Every one counts! If it could be more helpful, please raise an issue report. [View the store page](https://marketplace.visualstudio.com/items?itemName=saropa.claude-chat-explorer) · [Report an issue](https://github.com/saropa/claude-chat-explorer/issues)

"View the store page" is the plain listing URL, not the review tab. "Report an issue" is this repository's GitHub issues page.

**Buttons, in this order:** `Rate on Marketplace`, `Rate on Open VSX`, `Not now`, `Don’t ask again`

**URLs** (extension id `saropa.claude-chat-explorer`):

| Use | URL |
|---|---|
| Inline "View the store page" link | https://marketplace.visualstudio.com/items?itemName=saropa.claude-chat-explorer |
| `Rate on Marketplace` | https://marketplace.visualstudio.com/items?itemName=saropa.claude-chat-explorer&ssr=false#review-details |
| `Rate on Open VSX` | https://open-vsx.org/extension/saropa/claude-chat-explorer/reviews |
| Inline "Report an issue" link | https://github.com/saropa/claude-chat-explorer/issues |

**Rules**

1. Count successful real uses of the main feature (see "Trigger"). Activation does not count.
2. First prompt on the 2nd successful use: show when `useCount >= 2 + deferrals * 10`.
3. `Rate on Marketplace` or `Rate on Open VSX`: store `dismissed = true`, open that review URL. Never ask again.
4. `Don’t ask again`: store `dismissed = true`.
5. `Not now`, or the toast closed without a choice: `deferrals + 1` (asks again after 10 more uses).
6. When `dismissed` is true, return before counting or showing.
7. State lives in `context.globalState`: `saropaChats.rate.dismissed`, `saropaChats.rate.useCount`, `saropaChats.rate.deferred`.
8. Only one toast at a time: hold an in-memory "prompt open" flag while the toast is unresolved, so a further use cannot stack a second one.
9. Fire-and-forget; a failure in the prompt never affects the feature that triggered it.
10. Clicking either inline link does not resolve the toast and cannot be detected, so it changes no state. Only the buttons and closing the toast do.

**Opt-out setting:** none exists. `saropaChats.contextWarnings` is feature-specific and does not govern this prompt.

**Localization:** use `vscode.l10n.t` as the rest of the extension does. The repo has no `l10n/` bundles and no `l10n` field in `package.json`, so the text is English only today; do not add a translation pipeline as part of this work.

**Existing state to migrate:** none.

---

## CLI

No user-facing CLI. `package.json` has no `bin`; `scripts/**` is excluded by `.vscodeignore`. `resources/keep_warm.js` and `resources/uninstall_keepwarm.js` ship in the VSIX but are run by Claude Code and VS Code, not by users. Do **not** add a notice to them: the stderr of `keep_warm.js` is read by Claude Code as an instruction.

---

## Edge Cases

1. **Resume triggered from the context-warning toast** — counts; the rating toast may follow it.
2. **Several windows** — `globalState` is shared; the in-flight guard is per window.

---

## Acceptance criteria

- [ ] No prompt on activation, install or reload alone.
- [ ] No prompt after the 1st successful use; prompt after the 2nd.
- [ ] Failed or canceled uses do not count.
- [ ] Message text and four button labels match this report exactly in English; all are localized strings.
- [ ] "View the store page" opens the plain listing page, "Report an issue" opens the GitHub issues page, and each rate button opens its own review URL.
- [ ] Either rate button, or `Don’t ask again`, means no prompt ever again, including after restart and update.
- [ ] `Not now` and closing the toast each bring the prompt back on the 10th following use, not before.
- [ ] A second qualifying use while the toast is open shows no second toast.
- [ ] Unit tests cover threshold, deferral, dismissal and any migration.
- [ ] Toast seen in an Extension Development Host (screenshot), light and dark theme, both links rendered as links.
- [ ] `CHANGELOG.md` updated.
- [ ] `npm run compile` and the check scripts pass.
- [ ] Resume still works and reports its result unchanged.

---

## Decision

---

## Implementation Notes

Suggested module: `src/ratePrompt.ts`, with the threshold logic free of `vscode` imports so a `scripts/checks/` script can drive it. `tryResume` is on a class without the context; pass a callback from `activate` (`src/extension.ts:490`).

---

## Commits
