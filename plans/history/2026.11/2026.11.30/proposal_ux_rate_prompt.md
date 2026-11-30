# PROPOSAL: "Please rate" prompt for Saropa Chats

**Status: Closed**

<!-- Open → Accepted → In Progress → Closed (or Declined, with rationale in Decision) -->

Created: 2026-11-29
Type: UX improvement
Related area: Search / Export (resume)

---

## Ruling

- One information message, with `{name}` set to the extension's display name:
  > Finding {name} helpful? A quick rating or review helps other developers find it, and it really motivates the people building it. Every one counts!
- Two buttons:
  - `Rate on Marketplace` opens `https://marketplace.visualstudio.com/items?itemName=<publisher>.<name>&ssr=false#review-details`
  - `Rate on Open VSX` opens `https://open-vsx.org/extension/<publisher>/<name>/reviews`
- Display name, publisher and name come from the manifest (`context.extension.packageJSON`).
- Shown once ever, after the 2nd successful resume. The same session twice counts.
- Stored in `globalState`: `saropaChats.rate.shown` (saved before the message is shown) and `saropaChats.rate.resumes` (counter). Nothing else.
- One standalone file, `src/ratePrompt.ts`. Failures are logged and never break activation or resume.
- No migration.
- Excluded: cross-window coordination, tokens or markers, timers, date handling, stored-data validation, extra buttons or links, status bar confirmations, dependency injection, tests and check scripts, in-flight guards.

---

## Decision

Closed as implemented; the prompt has not been run in VS Code, so the manual checks below are not verified there and stay unticked.

---

## Outstanding

- [ ] Message seen in an Extension Development Host.
- [ ] Each button opens its review page.
- [ ] Resume still works with the hook in place.
