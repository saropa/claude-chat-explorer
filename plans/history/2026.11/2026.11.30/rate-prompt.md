# Rating prompt

The extension had no way to ask for a store rating, and every published Saropa extension is to show the same prompt. The objective was a single notification, shown only after real use of the resume feature, that never interferes with the resume that triggered it.

## Finish Report (2026-11-30)

The specification is `bugs/proposal_ux_rate_prompt.md`. The proposal stays open in `bugs/` because the manual checks listed below have not been run.

### Behavior
- Distinct conversations count, once each. The prompt shows on the 2nd one resumed successfully. The ruled formula is `useCount >= 2 + deferrals * 10`.
- The counted ids are stored in `saropaChats.rate.seen`, newest 500. An id dropped by the cap can count once more. A stored value of the wrong shape reads as empty. Nothing is written after a permanent answer.
- `Rate on Marketplace`, `Rate on Open VSX` and `Don’t ask again` end the prompt permanently. The two rate buttons open their review page.
- `Not now`, or closing the toast, brings the prompt back on the 10th following distinct conversation. The deferral also sets `useCount` back to the threshold just answered, so a toast left unanswered across window reloads cannot shorten the gap.
- A toast answered late in one window does not wind back a later deferral recorded by another window.
- One toast is open at a time per window. Resumes made while it is open are neither counted nor remembered.
- A failed resume does not count, and neither does one made without the agent extension installed. The second case needs its own check because the URI fallback in `openChat` can report success with no agent present.
- When a review page does not open, its address is written to the output channel, and a message offers `Copy link`, which copies the address and confirms it. A failed copy is only logged.
- A stored counter that is not a finite number reads as 0.
- The English wording, button labels, addresses and thresholds match the specification.

### Changes
- `src/ratePrompt.ts`: addresses, state keys, thresholds, English strings and the flow, with no `vscode` import.
- `src/ratePromptUi.ts`: wiring to `globalState`, localization, the toast, the browser opener and the agent extension check.
- `src/extension.ts`: `tryResume` reports each successful resume, with its id, through `resumedHook`, which is set during activation.
- `src/resume.ts`: exports `AGENT_EXTENSION_ID`. `src/diagnostics.ts` uses it.
- `scripts/checks/check_rate.js`: new check, part of `vscode:prepublish` in `package.json`.
- `README.md`: the Privacy list names the stored rating-prompt state.
- `l10n/bundle.l10n.json`: regenerated from source to hold the new English strings.
- `CHANGELOG.md`: entry under Unreleased.

### Verification
- `npm run compile`: exit 0.
- `npm run vscode:prepublish`: exit 0, including `check_rate`.
- `check_rate` runs the flow over in-memory state and a stand-in `vscode` module. It covers wording, thresholds, distinct counting and its cap, deferral (including after reloads), dismissal, the Copy link fallback, the one-toast guard, failure isolation and the wiring from `tryResume` (by source inspection).

### Unverified
- The toast has not been seen in an Extension Development Host. Light theme, dark theme, link rendering and screenshots are outstanding.
- No link or button has been clicked in VS Code, and no store or issue page has been loaded.
- The failure message, `Copy link` and the real clipboard have not been exercised in VS Code.
- No resume has been run by hand with the hook in place.
- Persistence across a real restart or update is simulated only.
- The URI fallback result with no agent extension installed comes from reading the code, not from a run.
