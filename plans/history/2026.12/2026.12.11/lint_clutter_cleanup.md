# Lint clutter: unused code and style nitpicks

**Status: Done**

## Outcome

`npm run lint` reports 0 warnings (was 57).

- Unused variables and imports: removed.
- no-useless-escape: flagged backslashes removed; each changed regex matches the same as before.
- no-control-regex: rule disabled. The sanitizer regexes match control characters on purpose.
- no-useless-spread: rule disabled. The spreads snapshot collections the loop body mutates; without it the loop at `src/chatColors.ts:173` (delete and re-insert while iterating the map keys) would never end.
- no-new-array: rule disabled. `new Array(n)` preallocates.
- unbound-method: `BrowserDeps` members are function-typed properties.
- await-thenable (`src/files.ts`): the `map` callbacks are async.
- no-misused-spread (`src/regenTitles.ts`): intentional code-point split, disabled on that line.
- The "lint extension" task no longer runs on folder open; the Oxc extension reports the same findings.

Severity: Low (cleanup)

Lint output as reported by the tool. None of these is a confirmed defect.

Lint command:

```bash
cd D:/src/claude-chat-explorer
npm run lint
```

Paths are relative to the repo root.

## 1. Unused variables and imports (6)

Remove them in code. Greying them out in the editor is not enough.

- [x] `src/activity.ts:4` `pickBusiest`
- [x] `src/activityHtml.ts:71` `tr`
- [x] `src/activityHtml.ts:453` `tr`
- [x] `src/chatWork.ts:7` `MadeOut`
- [x] `src/optionsHtml.ts:2` `escHtml`
- [x] `src/workModel.ts:17` `L_REASON`

## 2. Style nitpicks (48)

### no-useless-escape (16)

- [x] `src/gitInfo.ts:14`
- [x] `src/wipGit.ts:137`
- [x] `src/workMade.ts:14`
- [x] `src/workMatch.ts:122`
- [x] `src/workMatch.ts:180`
- [x] `src/workModel.ts:272` (x4)
- [x] `src/workRepo.ts:180` (x6)
- [x] `src/workRepo.ts:200`

### no-control-regex (9): rule disabled

- [x] `src/parse.ts:72`
- [x] `src/wipGit.ts:137`
- [x] `src/wipParse.ts:58`
- [x] `src/wipParse.ts:102`
- [x] `src/wipParse.ts:120`
- [x] `src/wipPrs.ts:18`
- [x] `src/workModel.ts:272`
- [x] `src/workRepo.ts:130`
- [x] `src/workRepo.ts:188`

### no-useless-spread (12): rule disabled

- [x] `src/activityAll.ts:30`
- [x] `src/activityIdle.ts:271`
- [x] `src/activityIdle.ts:272`
- [x] `src/bgAgents.ts:55`
- [x] `src/chatColors.ts:113`
- [x] `src/chatColors.ts:173`
- [x] `src/client.ts:81`
- [x] `src/debounced.ts:25`
- [x] `src/hub.ts:17`
- [x] `src/index.ts:171`
- [x] `src/index.ts:200`
- [x] `src/index.ts:201`

### unbound-method (5)

- [x] `src/activityBrowser.ts:37` (x5)

### no-new-array (6): rule disabled

- [x] `src/blob.ts:34` (x3)
- [x] `src/chatColors.ts:133`
- [x] `src/chatColors.ts:135`
- [x] `src/wipExec.ts:41`
