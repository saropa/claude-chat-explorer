# Lint clutter: unused code and style nitpicks

**Status: Open**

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

- [ ] `src/activity.ts:4` `pickBusiest`
- [ ] `src/activityHtml.ts:71` `tr`
- [ ] `src/activityHtml.ts:453` `tr`
- [ ] `src/chatWork.ts:7` `MadeOut`
- [ ] `src/optionsHtml.ts:2` `escHtml`
- [ ] `src/workModel.ts:17` `L_REASON`

## 2. Style nitpicks (48)

### no-useless-escape (16)

- [ ] `src/gitInfo.ts:14`
- [ ] `src/wipGit.ts:137`
- [ ] `src/workMade.ts:14`
- [ ] `src/workMatch.ts:122`
- [ ] `src/workMatch.ts:180`
- [ ] `src/workModel.ts:272` (x4)
- [ ] `src/workRepo.ts:180` (x6)
- [ ] `src/workRepo.ts:200`

### no-control-regex (9)

- [ ] `src/parse.ts:72`
- [ ] `src/wipGit.ts:137`
- [ ] `src/wipParse.ts:58`
- [ ] `src/wipParse.ts:102`
- [ ] `src/wipParse.ts:120`
- [ ] `src/wipPrs.ts:18`
- [ ] `src/workModel.ts:272`
- [ ] `src/workRepo.ts:130`
- [ ] `src/workRepo.ts:188`

### no-useless-spread (12)

- [ ] `src/activityAll.ts:30`
- [ ] `src/activityIdle.ts:271`
- [ ] `src/activityIdle.ts:272`
- [ ] `src/bgAgents.ts:55`
- [ ] `src/chatColors.ts:113`
- [ ] `src/chatColors.ts:173`
- [ ] `src/client.ts:81`
- [ ] `src/debounced.ts:25`
- [ ] `src/hub.ts:17`
- [ ] `src/index.ts:171`
- [ ] `src/index.ts:200`
- [ ] `src/index.ts:201`

### unbound-method (5)

- [ ] `src/activityBrowser.ts:37` (x5)

### no-new-array (6)

- [ ] `src/blob.ts:34` (x3)
- [ ] `src/chatColors.ts:133`
- [ ] `src/chatColors.ts:135`
- [ ] `src/wipExec.ts:41`
