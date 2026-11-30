# BUG: CHANGELOG has no backlink to saropa.com

**Status: Open**

<!-- Status values: Open → Investigating → Fix Ready → Closed -->

Created: 2026-11-26
Area: Docs / Packaging
File(s): `CHANGELOG.md`, `package.json` (line 16)
Severity: Low
Extension version: 1.3.0

---

## Summary

The changelog and package metadata of claude-chat-explorer (product name Saropa Chats) carry no link to saropa.com. saropa.com will publish each tool's full changelog as web pages at `https://saropa.com/developers/<slug>/changelog/` (current major) and `https://saropa.com/developers/<slug>/changelog/<N>.x/` (older majors), with per-release anchors such as `#v9-8-3`. The same text also lives on GitHub, pub.dev and the VS Code Marketplace, and those sites do not allow a canonical pointing elsewhere. With no link back, every mirror copy competes with the saropa.com page instead of pointing at it, so Google has no signal that saropa.com is the original. Background: `D:\src\saropa.com\plans\PLAN_DEVELOPER_CHANGELOGS.md`, section "Being treated as the original source".

---

## Attribution Evidence

```bash
grep -rn "saropa.com/developers" CHANGELOG.md package.json
grep -n '"homepage"' package.json
grep -n '\[log\]' CHANGELOG.md
grep -n "^## " CHANGELOG.md | head -3
```

Findings on 2026-11-26: no `saropa.com/developers` match; homepage is `https://github.com/saropa/claude-chat-explorer#readme`; no `[log]` match; headings are `## Unreleased`, `## 1.3.0`, `## 1.2.0`. `package.json` version is 1.3.0 (the checked-in `.vsix` is 1.2.0). No archive file exists.

---

## Blocked on

Do not ship any saropa.com link until that URL returns HTTP 200. The pages are not live yet as of 2026-11-26. Check before merging:

```bash
curl -sI https://saropa.com/developers/saropa-chats/changelog/
curl -sI https://saropa.com/developers/
```

Every URL must answer `HTTP/... 200`. A 404 means the link is not shippable.

---

## Fix

### a. Header line

Add one line to `CHANGELOG.md` (headings are `## 1.3.0`, without brackets; the top heading may be `## Unreleased`) directly under the title/intro, above the first version heading and outside the HTML maintenance comment:

> Full release history: <https://saropa.com/developers/saropa-chats/changelog/>

### b. Per-release link

No `[log](...)` convention exists in this repo. Release entries are bullet lists (`- Fixed: ...`) with no overview line. Add one fresh: a line directly under each released heading, `[saropa.com](https://saropa.com/developers/saropa-chats/changelog/#vX-Y-Z)`, with the version taken from the heading (`## 1.3.0` becomes `#v1-3-0`). Skip the `## Unreleased` section: it has no page anchor until released. Document the convention in the changelog header. Back-fill existing releases or apply from the next release only; owner decision.

Anchor rule: take the version, replace every dot with a hyphen, prefix `v` (`9.8.3` becomes `#v9-8-3`). This repo has no archive, so every release uses `/changelog/#vX-Y-Z`.

Update the maintenance-comment instructions (or the header note, where no maintenance comment exists) AND the tooling and its tests:

- scripts/checks/check_guards.js (check 0 reads the top `## ` heading of `CHANGELOG.md` and compares it to the `package.json` version; the new line under a heading must not break that parse)
- `its test, if present under scripts/`

### c. Package metadata

- `package.json` line 16: `"homepage": "https://github.com/saropa/claude-chat-explorer#readme"` becomes `"homepage": "https://saropa.com/developers/"`.
- Keep `repository` and `bugs` as they are.

---

## Acceptance

- The header link and the per-release links resolve (HTTP 200).
- The `package.json` homepage shows on the Marketplace after the next publish.
- The tooling tests pass: `scripts/checks/check_guards.js` and its tests.
