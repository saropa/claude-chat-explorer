# PROPOSAL: "Please rate" prompt for Saropa Chats

**Status: In Progress** (implemented, not committed; the Extension Development Host check is outstanding)

<!-- Open → Accepted → In Progress → Closed (or Declined, with rationale in Decision) -->

Created: 2026-11-29
Type: UX improvement
Related area: Search / Export (resume)

---

## Summary

Saropa Chats has no rating prompt. Every published Saropa extension is to show the same one.

---

## Motivation

Published: yes. Marketplace: a gallery-sourced install of 1.3.0 is present on the maintainer's machine. Open VSX: `scripts/publish.py:672-673` publishes the VSIX there unless `--skip-openvsx` is passed. The live store listings were not queried.

**Before this work:** no rating prompt, no rating-related code or `globalState` key (grep of `src/` for `rate`, `rating`, `marketplace`, `open-vsx` finds no prompt).

---

## Trigger

**Event:** the successful resume of a 2nd distinct chat. Resuming a chat that already counted does not count again.

**Call site:** `Provider.tryResume(id)` in `src/extension.ts`, which passes the chat id to the prompt. Every resume path funnels through it: list and search results, editor view, Open Work (row open and the clean-up Resume button), usage, context warner, Activity caption, and Activity in the browser. Not resumes, and not counted: Copy resume command, New session, opening a web session (a read-only Markdown view).

Count only when `openChat` (`src/resume.ts`) resolves `true`; a rejected id or a missing agent extension does not count. `openChat` alone does not guarantee the second half: with no agent extension the command fails, and the URI fallback can still resolve `true` (VS Code accepts the link and offers to install). The prompt therefore also requires `anthropic.claude-code` to be present before counting.

---

## Required behavior

Reference implementation: `D:\src\saropa_lints\extension\src\ratePrompt.ts` (called from `extension\src\extension.ts:1014`). Copy the flow, including its in-flight guard (`promptInFlight`), with the wording below (newer than the reference's). Two things go beyond the reference: distinct-chat counting (rules 1, 2 and 7) and the Copy link fallback (rule 11).

**Message** (one localized string; the two URLs are passed as `{url}` and `{issuesUrl}`-style parameters so translators cannot alter them):

> Finding Saropa Chats helpful? A quick rating or review helps other developers find it, and it really motivates the people building it. Every one counts! If it could be more helpful, please raise an issue report. [View the store page](https://marketplace.visualstudio.com/items?itemName=saropa.claude-chat-explorer) · [Report an issue](https://github.com/saropa/claude-chat-explorer/issues)

"View the store page" is the plain listing URL, not the review tab. "Report an issue" is this repository's GitHub issues page.

**Buttons, in this order:** `Rate on Marketplace`, `Rate on Open VSX`, `Not now`, `Don’t ask again`

**When a review page does not open:** `The review page could not be opened.` with the button `Copy link`. After copying: `Review link copied.`

**URLs** (extension id `saropa.claude-chat-explorer`):

| Use | URL |
|---|---|
| Inline "View the store page" link | https://marketplace.visualstudio.com/items?itemName=saropa.claude-chat-explorer |
| `Rate on Marketplace` | https://marketplace.visualstudio.com/items?itemName=saropa.claude-chat-explorer&ssr=false#review-details |
| `Rate on Open VSX` | https://open-vsx.org/extension/saropa/claude-chat-explorer/reviews |
| Inline "Report an issue" link | https://github.com/saropa/claude-chat-explorer/issues |

**Rules**

1. Count distinct chats resumed successfully (see "Trigger"). A chat counts once. Activation does not count. In the rules below, a "use" is the resume of a chat not counted before.
2. First prompt on the 2nd use: show when `useCount >= 2 + deferrals * 10`.
3. `Rate on Marketplace` or `Rate on Open VSX`: store `dismissed = true`, open that review URL. Never ask again.
4. `Don’t ask again`: store `dismissed = true`.
5. `Not now`, or the toast closed without a choice: `deferrals + 1`, and `useCount` is set to the threshold just answered (`2 + oldDeferrals * 10`), so the next prompt is exactly the 10th following use. Nothing is written if another window has meanwhile recorded a later deferral.
6. When `dismissed` is true, return before counting or showing.
7. State lives in `context.globalState`: `saropaChats.rate.dismissed`, `saropaChats.rate.useCount`, `saropaChats.rate.deferred`, `saropaChats.rate.seen` (ids of counted chats, newest 500; a value of the wrong shape reads as empty). Nothing is written once dismissed.
8. Only one toast at a time: hold an in-memory "prompt open" flag while the toast is unresolved, so a further use cannot stack a second one.
9. Fire-and-forget; a failure in the prompt never affects the feature that triggered it.
10. Clicking either inline link does not resolve the toast and cannot be detected, so it changes no state. Only the buttons and closing the toast do.
11. When a rate button's review page does not open (`openExternal` resolves `false` or throws), write the address to the output channel and show the message above; `Copy link` puts that review URL on the clipboard and confirms it.

**Opt-out setting:** none exists. `saropaChats.contextWarnings` is feature-specific and does not govern this prompt.

**Localization:** use `vscode.l10n.t` as the rest of the extension does. The English strings are the `RATE_STRINGS` table, collected into `l10n/bundle.l10n.json` by `npm run l10n:extract`. No translated locale files exist, so the text is English only today; no translation is run as part of this work.

**Existing state to migrate:** none.

---

## CLI

No user-facing CLI. `package.json` has no `bin`; `scripts/**` is excluded by `.vscodeignore`. `resources/keep_warm.js` and `resources/uninstall_keepwarm.js` ship in the VSIX but are run by Claude Code and VS Code, not by users. Do **not** add a notice to them: the stderr of `keep_warm.js` is read by Claude Code as an instruction.

---

## Edge Cases

1. **Resume triggered from the context-warning toast** — counts like any other resume (once per chat); the rating toast may follow it.
2. **Several windows** — `globalState` is shared; the in-flight guard is per window, so two windows can each show a toast. A later `Not now` writes nothing once another window has dismissed the prompt.
3. **Uses while the toast is open** — ignored: not counted and not remembered, so the same chat can count later.
4. **Toast still unanswered when the window closes or reloads** — no answer is written, so the next use of a chat not yet counted prompts again. A following `Not now` winds `useCount` back (rule 5), so the next prompt is still the 10th following use; the remembered ids are kept.
5. **Toast moved to the notification center** — still unanswered; the guard holds until it is closed or the window ends.
6. **Browser does not open after a rate button** (declined link confirmation, or an error) — `dismissed` stays `true`; the address is written to the Saropa Chats output and offered with `Copy link` (rule 11). If copying itself fails, only the log records it.
7. **Resuming a chat again, open or not** — does not count if that chat already counted.
8. **Agent extension missing or disabled** — not counted (see "Trigger").
9. **More than 500 counted chats** — the oldest id is dropped, so that chat counts once more if resumed again.
10. **Several windows writing at once** — a lost write can let a chat count twice or one use go missing.

---

## Acceptance criteria

- [x] No prompt on activation, install or reload alone. — check_rate: building the hook writes and shows nothing; `tryResume` is the only caller
- [x] No prompt after the 1st distinct chat resumed; prompt after the 2nd. — check_rate
- [x] Resuming an already counted chat does not count, including after a reload and toward the 10 of a deferral. — check_rate
- [x] Failed or canceled uses do not count. — check_rate: `openChat` false cases, missing agent, source check that only a `true` result reports a use
- [x] Message text, four button labels and the Copy link strings match this report exactly in English; all are localized strings. — check_rate, with a stand-in `vscode.l10n.t`
- [ ] "View the store page" opens the plain listing page, "Report an issue" opens the GitHub issues page, and each rate button opens its own review URL. — unverified in VS Code: check_rate covers the four addresses and what each button passes to `openExternal`; no link was clicked and no page was loaded
- [x] Either rate button, or `Don’t ask again`, means no prompt ever again, including after restart and update. — check_rate, restart simulated by a new instance over the same state
- [x] `Not now` and closing the toast each bring the prompt back on the 10th following distinct chat, not before. — check_rate, including the unanswered-reload case
- [x] A review page that does not open shows the message with `Copy link`, which copies that review URL and confirms it. — check_rate, with a stand-in `vscode`; not seen in VS Code
- [x] A second qualifying use while the toast is open shows no second toast. — check_rate, one window
- [x] Unit tests cover threshold, deferral, dismissal and any migration. — `scripts/checks/check_rate.js`; there is no migration
- [ ] Toast seen in an Extension Development Host (screenshot), light and dark theme, both links rendered as links. — unverified: not run
- [x] `CHANGELOG.md` updated. — under Unreleased
- [x] `npm run compile` and the check scripts pass. — `npm run vscode:prepublish`, exit 0
- [ ] Resume still works and reports its result unchanged. — unverified in VS Code: `tryResume` returns the `openChat` result (source check, compile, existing checks pass); no resume was run by hand

---

## Decision

Accepted. Original wording, labels, addresses and thresholds unchanged. Added by approval: distinct-chat counting and the Copy link fallback.

---

## Implementation Notes

- `src/ratePrompt.ts` — URLs, state keys, thresholds, English strings and the flow; no `vscode` import.
- `src/ratePromptUi.ts` — wiring to `globalState`, `vscode.l10n.t`, the toast, `openExternal`, the clipboard and the agent extension check.
- `src/extension.ts` — `Provider.resumedHook`, called by `tryResume` on success, set in `activate`.
- `src/resume.ts` — `AGENT_EXTENSION_ID` exported, also used by `src/diagnostics.ts`.
- `scripts/checks/check_rate.js` — added to `vscode:prepublish` in `package.json`.
- `l10n/bundle.l10n.json` — regenerated for the new strings.

---

## Commits
