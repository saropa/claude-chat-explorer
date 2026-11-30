# Rating prompt

The extension had no way to ask for a store rating. The objective is a single message after real use of the resume feature, in as little code as possible, that never interferes with the resume that triggered it.

## Finish Report (2026-11-30)

The specification is `plans/history/2026.11/2026.11.30/proposal_ux_rate_prompt.md`. The proposal is closed, and its manual checks stay unticked because they have not been run. The first implementation was replaced by a simpler one before any release.

### Behavior
- After the 2nd successful resume, one message asks for a rating or review. The same session resumed twice counts.
- The buttons are `Rate on Marketplace` and `Rate on Open VSX`. Each opens that review page.
- The message is shown once ever. The flag is saved before the message appears.
- Only the flag and a resume counter are stored.
- The display name and both addresses are built from the extension manifest.
- A failure is written to the output channel and does not affect activation or the resume.

### Changes
- `src/ratePrompt.ts`: the whole feature.
- `src/extension.ts`: `tryResume` reports each successful resume through `resumedHook`, which is set during activation.
- `src/ratePromptUi.ts` and `scripts/checks/check_rate.js`: removed, along with the check's `vscode:prepublish` step and its extractor forwarder entry.
- `src/resume.ts` and `src/diagnostics.ts`: restored to their earlier form.
- `README.md`, `CHANGELOG.md` and `l10n/bundle.l10n.json`: updated to match.

### Verification
- `npm run compile` and `npm run vscode:prepublish`: exit 0.
- A throwaway script ran the compiled module against a stand-in `vscode`: flag saved before the message, shown once, failures logged and not thrown. It is not part of the repository.
- No check in the repository covers the feature.

### Unverified
- The message has not been seen in an Extension Development Host.
- No button has been clicked in VS Code and no store page has been loaded.
- No resume has been run by hand with the hook in place.
- Persistence across a restart is not exercised.
