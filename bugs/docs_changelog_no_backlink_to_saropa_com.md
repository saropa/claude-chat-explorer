# BUG: CHANGELOG has no backlink to saropa.com

**Status: Fixed** (in the working tree, not committed or published. Unverified: `npm run vscode:prepublish` on the real tree, a real or dry run of `scripts/publish.py`, and the Marketplace homepage after publish.)

<!-- Status values: Open → Investigating → Fix Ready → Fixed → Closed -->

Created: 2026-11-26
Area: Docs / Packaging
File(s): `CHANGELOG.md`, `package.json` (`homepage`, `vscode:prepublish`), `scripts/publish.py`, `scripts/checks/check_changelog_links.js`, `scripts/checks/check_publish_links.py`
Severity: Low
Extension version: 1.3.0

---

## Summary

The changelog and package metadata of claude-chat-explorer (product name Saropa Chats) carry no link to saropa.com. saropa.com will publish each tool's full changelog as web pages at `https://saropa.com/developers/<slug>/changelog/` (current major) and `https://saropa.com/developers/<slug>/changelog/<N>.x/` (older majors), with per-release anchors such as `#v9-8-3`. The same text also lives on GitHub, pub.dev and the VS Code Marketplace, and those sites do not allow a canonical pointing elsewhere. With no link back, every mirror copy competes with the saropa.com page instead of pointing at it, so Google has no signal that saropa.com is the original. Background: `D:\src\saropa.com\plans\history\2026.11\2026.11.26\plan_developer_changelogs.md`, section "Being treated as the original source".

---

## Attribution Evidence

```bash
grep -rn "saropa.com/developers" CHANGELOG.md package.json
grep -n '"homepage"' package.json
grep -n '\[log\]' CHANGELOG.md
grep -n "^## " CHANGELOG.md | head -3
```

Findings before the fix: no `saropa.com/developers` match; homepage was `https://github.com/saropa/claude-chat-explorer#readme`; no `[log]` match; top headings `## Unreleased`, `## 1.3.0`, `## 1.2.0`. `package.json` version 1.3.0, tag `v1.3.0` exists. The repo has no changelog archive file; the website does have archive pages.

---

## Link verification (not blocked)

The pages are live. On 2026-11-30 these answered HTTP 200: `/developers/`, `/developers/saropa-chats/changelog/`, `.../changelog/0.x/`, `.../changelog/1.x/`.

A 200 on a `#fragment` URL proves nothing: check for `id="vX-Y-Z"` in the page HTML. The main page holds 1.0.0 to 1.3.0; `0.x/` holds 0.25.1 to 0.49.0. All 29 released headings have a matching anchor; none is missing.

---

## Fix

### a. Header line

Add one line to `CHANGELOG.md` (headings are `## 1.3.0`, without brackets; the top heading may be `## Unreleased`) directly under the title/intro, above the first version heading and outside the HTML maintenance comment:

> Full release history: <https://saropa.com/developers/saropa-chats/changelog/>

### b. Per-release link

A line directly under each released heading, `[saropa.com](<page>#vX-Y-Z)`, followed by a blank line (saropa.com's Markdown renderer does not let a list interrupt a paragraph). Owner decision: back-filled under all released headings. `## Unreleased` and `## Before 0.25.1` get no link.

Anchor rule: replace every dot of the version with a hyphen, prefix `v` (`9.8.3` becomes `#v9-8-3`). `<page>` is `/changelog/` for the current major (1.x) and `/changelog/0.x/` for 0.x. After a new major, existing `/changelog/#v1-...` links are forwarded to `1.x/` by a script on the page.

Tooling:

- A maintenance comment in `CHANGELOG.md` documents the convention.
- `scripts/publish.py` writes the link when it releases a version. A new release's anchor exists only after saropa.com rebuilds its pages.
- `scripts/checks/check_changelog_links.js` guards the links and runs `check_publish_links.py`. `check_guards.js` is unchanged.

### c. Package metadata

- `package.json`: `"homepage": "https://github.com/saropa/claude-chat-explorer#readme"` becomes `"homepage": "https://saropa.com/developers/"`.
- Keep `repository` and `bugs` as they are.

---

## Acceptance

- Met: the header link answers 200 and every per-release anchor exists in the page HTML.
- Unverified until publish: the `package.json` homepage shows on the Marketplace.
- Met: `node scripts/checks/check_guards.js` passes.
- Met on `HEAD` plus only this fix: `npm run vscode:prepublish` exits 0.
- Unverified: `npm run vscode:prepublish` on the real tree.

---

## Finish Report (2026-11-30)

Scope: docs and scripts, plus two `package.json` fields. No extension source is involved.

### Defect

Neither the changelog nor the package metadata linked to saropa.com, so mirror copies of the changelog gave search engines no pointer to the original.

### Change

- `CHANGELOG.md`: header history link, maintenance comment, a link line under each of the 29 released headings, one Unreleased entry.
- `package.json`: `homepage` is `https://saropa.com/developers/`; `check_changelog_links.js` runs in `vscode:prepublish` after `check_guards.js`.
- `scripts/publish.py`: `CHANGELOG_URL`, `release_link`, `ensure_release_link`, `link_release`, and the link handling in each path that creates a release heading.

### Review findings and fixes

- Unreleased bullets merged into a hand-written entry with a blank line before its link landed above the link. The heading is now normalized to exactly heading, link, blank line.
- A link copied from another version was accepted as correct. It is now replaced.
- 0.x versions were given the bare page. They now get the `0.x/` page.
- An entry holding only the link lost the `Release X.Y.Z` fallback in the GitHub release notes. The notes now hold that title and the link.
- A hand-written heading ahead of `package.json`, and a heading built from the git log, were committed without the link, which produced a second `chore: release` commit. Both paths now link before committing.
- The link prefix was written twice. It is one constant, `LINK_PREFIX`.
- `CHANGELOG.md` had been rewritten with CRLF endings (386 lines) against the repo's `eol=lf` rule. It is LF again. `package.json` and `publish.py` were LF. None of the three has a byte order mark.
- `publish.py` wrote `CHANGELOG.md` through `Path.write_text`, which emits CRLF on Windows. All three writes now pass `newline="\n"`.

### Guards

- `check_changelog_links.js` fails on a missing or wrong release link, a missing blank line, a missing header link, or a link under Unreleased. The newest entry is exempt while it has no git tag, because a dry run packages without writing the link. The base URL is read from `publish.py`.
- `check_publish_links.py` covers the link functions, the one-commit rule for each release path, the merge case, dry-run behavior and LF output, with git and npm faked. Without Python 3.10 or later the guard prints a warning and skips these tests.

### Verification

- A clone of `HEAD` plus only this fix: `npm ci` exit 0, `npm run vscode:prepublish` exit 0.
- The guard exits 1 on each of five broken samples: wrong 0.x page, wrong anchor, removed link, removed header link, link under Unreleased.

### Not verified

- `npm run vscode:prepublish` on the real tree.
- A real or dry run of `publish.py`.
- The `homepage` value as shown on the Marketplace.
- The saropa.com forwarding of old anchors after a new major.
- The guard on a machine without Python or without git tags.

### Noted, unchanged

Release messages written by `publish.py` carry a `Co-Authored-By` trailer in four places. The trailer predates this fix.
