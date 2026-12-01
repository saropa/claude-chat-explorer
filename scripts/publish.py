#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Saropa Chats: publish pipeline (VS Code Marketplace + Open VSX).

Mirrors the Saropa publish scripts (same step order, flag style, exit codes).
Running with no flags PUBLISHES: stores, tag push and GitHub release.
GitHub is treated as safe: a dirty tree is committed and pushed, and local
commits ahead of origin/main are pushed, without prompting.

Open VSX is published by GitHub Actions, not by this machine: pushing the release tag starts
.github/workflows/release.yml, which calls this script (--ci-build, then --ci-openvsx) and
publishes with Open VSX trusted publishing (OIDC, no stored token). --openvsx-local also
publishes from this machine with OVSX_PAT, as a fallback when the workflow cannot run.

Release intro: every release section reads heading, blank, intro ending in the saropa.com
link (same line), blank, "### " groups. The intro is one very short plain paragraph saying what is in the
release, written by hand under "## Unreleased" above the groups. A real run refuses to
release without it, before anything is committed, pushed or written; a dry run warns.
A version whose tag already exists is released only through a new "## Unreleased" section;
if that holds just the intro, the entries come from the commit subjects since the tag.

Usage:
  python3 scripts/publish.py              # real publish (needs VSCE_PAT)
  python3 scripts/publish.py --dry-run    # preflight + build + package only

Prompts (interactive terminal only): tsc missing offers `npm ci` (default yes).
A failed preflight, check, build or package step asks "Retry / Ignore / Abort"
(Enter = Retry re-runs that step; Ignore warns and continues; Abort exits with
the usual code). Ignore is offered only for checks whose failure cannot publish
wrong code: a dirty working tree and the store metadata checks. Every other
failure (wrong branch, out of sync with origin, push, version, build, package)
offers Retry / Abort. If nobody answers a
Retry prompt within AUTO_RETRY_SECONDS (20 s) the step is retried automatically, as if R
was pressed; any keystroke cancels the timer, and after AUTO_RETRY_MAX (3) automatic
retries in a row the prompt waits indefinitely so a deterministic failure cannot loop
forever. Failures during
publish, tag and release exit at once. Without a terminal every failure exits at once.

Flags: --dry-run, --skip-marketplace, --skip-openvsx, --skip-tag, --skip-release,
       --openvsx-local, --allow-dirty (dry run only), --no-color.
       --skip-openvsx needs --skip-tag, because the tag push is what publishes to Open VSX.
CI only (release.yml): --ci-build TAG [--ci-source DIR], --ci-openvsx VSIX.
Environment: VSCE_PAT (Marketplace), OVSX_PAT (--openvsx-local only). Values are never printed.

Exit codes:
  0 success            6 STORE_CHECK_FAILED   11 GIT_FAILED
  1 PREREQUISITE       7 PACKAGE_FAILED       12 PUBLISH_FAILED
  2 TREE_DIRTY         8 CONTENT_FAILED       13 RELEASE_FAILED
  3 REMOTE_SYNC        9 TOKEN_MISSING
  4 VERSION_MISMATCH  10 TAG_EXISTS
  5 BUILD_FAILED      14 INTRO_MISSING
"""

import argparse
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BRANCH = "main"
# The Open VSX trusted publisher registered on open-vsx.org names this exact workflow file, so
# renaming the file breaks publishing until the registration is recreated.
CI_WORKFLOW = "release.yml"
# Pinned so a new ovsx release cannot change what a release run does. Trusted publishing needs
# 1.1.0 or later; ovsx itself needs Node 22 or later (release.yml sets the Node version).
OVSX_PACKAGE = "ovsx@1.4.0"
# --skip-duplicate makes a retried workflow, or a run after --openvsx-local, succeed instead of
# failing on a version that is already there.
OVSX_PUBLISH = ["npx", "--yes", OVSX_PACKAGE, "publish", "--skip-duplicate"]
# Lines of output shown in CI, where the log is all there is to diagnose a failed run.
CI_LOG_LINES = 200
# saropa.com is the original of the changelog: every released heading links back to it, so the
# GitHub and Marketplace copies point search engines at the saropa.com page.
CHANGELOG_URL = "https://saropa.com/developers/saropa-chats/changelog/"
# Start of the per-release link: written by release_link(), matched by LINK_LINE and INLINE_LINK.
LINK_PREFIX = "[saropa.com]("
# A line that is nothing but that link (the older two-line layout, or an entry without an intro).
# A line with more text after the link is entry text.
LINK_LINE = re.compile(re.escape(LINK_PREFIX) + r"[^)]*\)\s*$")
# A changelog link closing an intro line, with the space before it. Limited to CHANGELOG_URL so
# a hand-written link to some other saropa.com page at the end of an intro is never removed.
INLINE_LINK = re.compile(r"\s*" + re.escape(LINK_PREFIX + CHANGELOG_URL) + r"[^)]*\)\s*$")
# A line that cannot be part of a release intro: indented text, a heading, list, rule, table,
# quote, code fence, HTML, or the link line itself. check_changelog_links.js reads this pattern
# from here, so it must stay valid as both a Python and a JavaScript regular expression.
NOT_PROSE = re.compile(r"^(\s|#|[-*+](\s|$)|\d+[.)]\s|---|___|\*\*\*|\||>|```|<|\[saropa\.com\]\([^)]*\)\s*$)")
# The "### " groups of a release section, in the order they appear. Empty groups are left out.
# "Internal" holds work with no effect on what an extension user sees or does.
GROUPS = ("Added", "Fixed", "Updated", "Internal")
# Commit-subject types that map to a group; every other subject is an update.
COMMIT_GROUPS = (
    ("feat", "Added"), ("fix", "Fixed"),
    ("test", "Internal"), ("chore", "Internal"), ("ci", "Internal"), ("build", "Internal"), ("refactor", "Internal"),
)
# Substrings a URL must contain one of (github.com/saropa/... is also Saropa, kept explicit).
ALLOWED_URLS = ("github.com/saropa/claude-chat-explorer", "saropa.com")
REQUIRED_IN_VSIX = {
    "extension/package.json": "package.json",
    "extension/images/icon.png": "images/icon.png",
    "extension/out/extension.js": "out/extension.js",
    "extension/out/worker.js": "out/worker.js",
    "extension/readme.md": "README.md",
    "extension/license.txt": "LICENSE",
    "extension/changelog.md": "CHANGELOG.md",
    # Without these the manifest shows raw %key% text and VS Code has no bundle folder to load.
    "extension/package.nls.json": "package.nls.json",
    "extension/l10n/bundle.l10n.json": "l10n/bundle.l10n.json",
}
# changelog_history.md: older release notes stay on GitHub (.vscodeignore). Names are lower-cased.
# .saropa/ and reports/ are untracked local output that vsce would otherwise pick up from the working tree.
FORBIDDEN_IN_VSIX = ("extension/plans/", "extension/scripts/", "extension/src/", "extension/changelog_history.md",
                     "extension/.saropa/", "extension/reports/")
# Seconds a failed-step prompt waits for an answer before retrying on its own, so an
# unattended run recovers from a transient failure (network blip, locked file).
AUTO_RETRY_SECONDS = 20
# Cap on automatic retries per guarded() call; past it the prompt waits forever so a step
# that fails every time (wrong branch, version mismatch) cannot loop without a human.
AUTO_RETRY_MAX = 3

EXIT = dict(
    PREREQUISITE=1, TREE_DIRTY=2, REMOTE_SYNC=3, VERSION_MISMATCH=4, BUILD_FAILED=5,
    STORE_CHECK_FAILED=6, PACKAGE_FAILED=7, CONTENT_FAILED=8, TOKEN_MISSING=9,  # unused: a missing token now means manual upload,
    TAG_EXISTS=10, GIT_FAILED=11, PUBLISH_FAILED=12, RELEASE_FAILED=13, INTRO_MISSING=14,
)

_color = sys.stdout.isatty()
MANUAL: list = []  # (store, upload URL, .vsix) for stores skipped for lack of a token


def _c(code: str, text: str) -> str:
    return f"\033[{code}m{text}\033[0m" if _color else text


def heading(text: str) -> None:
    print(f"\n{_c('36', '=' * 60)}\n  {_c('1', text)}\n{_c('36', '=' * 60)}")


def ok(text: str) -> None:
    print(f"  {_c('32', '[OK]')}   {text}")


def fail(text: str) -> None:
    print(f"  {_c('31', '[FAIL]')} {text}")


def warn(text: str) -> None:
    print(f"  {_c('33', '[WARN]')} {text}")


def info(text: str) -> None:
    print(f"  {_c('34', '[INFO]')} {text}")


class StepFailed(Exception):
    """A failed check; `ignore` says whether continuing past it is safe to offer."""

    def __init__(self, code: str, reason: str, ignore: bool) -> None:
        super().__init__(reason)
        self.code, self.reason, self.ignore = code, reason, ignore


def die(code: str, reason: str, ignore: bool = False) -> None:
    """Print a one-line reason and stop the step (guarded() may retry or ignore it)."""
    fail(reason)
    raise StepFailed(code, reason, ignore)


def finish(err: StepFailed) -> None:
    """Exit non-zero with the failure's code."""
    print(f"\n  Exit {EXIT[err.code]} ({err.code}): {err.reason}")
    sys.exit(EXIT[err.code])


def timed_input(prompt: str, seconds: float) -> str | None:
    """Read one line like input(), but return None if nothing is typed within `seconds`.

    The timer covers only the wait for the FIRST keystroke: once the user starts typing
    they are mid-answer, and retrying under their fingers would discard it. Ctrl+C raises
    KeyboardInterrupt and Ctrl+Z / closed stdin raises EOFError, matching input(), so
    callers keep their existing abort handling."""
    sys.stdout.write(prompt)
    sys.stdout.flush()
    deadline = time.monotonic() + seconds
    if os.name == "nt":
        # select() does not work on console handles on Windows, so poll msvcrt instead.
        import msvcrt

        chars: list[str] = []
        started = False  # True after the first keystroke; disables the timeout
        while True:
            if not msvcrt.kbhit():
                # Only the idle wait before the first key may time out.
                if not started and time.monotonic() >= deadline:
                    sys.stdout.write("\n")
                    return None
                time.sleep(0.1)
                continue
            started = True
            ch = msvcrt.getwche()  # reads one key and echoes it to the console
            if ch in ("\r", "\n"):
                sys.stdout.write("\n")
                return "".join(chars)
            if ch == "\x03":  # Ctrl+C arrives as a character in raw console reads
                raise KeyboardInterrupt
            if ch == "\x1a":  # Ctrl+Z is end-of-file on Windows consoles
                raise EOFError
            if ch in ("\x00", "\xe0"):
                # Function/arrow keys send a two-char sequence; swallow the second
                # char so it is not appended to the answer.
                msvcrt.getwch()
                continue
            if ch == "\x08":  # Backspace: getwche echoed it, so erase the glyph on screen
                if chars:
                    chars.pop()
                    sys.stdout.write(" \b")
                    sys.stdout.flush()
                continue
            chars.append(ch)
    # POSIX: wait for stdin to become readable, then read the whole line (the terminal
    # is in line mode, so readable means the user pressed Enter).
    import select

    ready, _, _ = select.select([sys.stdin], [], [], seconds)
    if not ready:
        sys.stdout.write("\n")
        return None
    line = sys.stdin.readline()
    if line == "":  # readline returns "" only at EOF
        raise EOFError
    return line.rstrip("\r\n")


def guarded(name: str, step, *args):
    """Run a step; on a failure ask Retry (default) / Ignore (if allowed) / Abort.

    An unanswered prompt retries by itself after AUTO_RETRY_SECONDS, at most
    AUTO_RETRY_MAX times per call. Without a terminal, exits at once with the failure's code."""
    auto_retries = 0  # automatic retries used so far; counts across repeated failures of this call
    while True:
        try:
            return step(*args)
        except StepFailed as err:
            if not sys.stdin.isatty():
                finish(err)
            opts = "Retry / Ignore / Abort [R/i/a]" if err.ignore else "Retry / Abort [R/a]"
            while True:
                # Timer only while automatic retries remain; afterwards wait indefinitely.
                timed = auto_retries < AUTO_RETRY_MAX
                prompt = f"  {name} failed. {opts}"
                if timed:
                    prompt += f" (auto-retry in {AUTO_RETRY_SECONDS} s, {auto_retries + 1} of {AUTO_RETRY_MAX})"
                prompt += ": "
                try:
                    if timed:
                        raw = timed_input(prompt, AUTO_RETRY_SECONDS)
                    else:
                        raw = input(prompt)
                except (EOFError, KeyboardInterrupt):
                    print()
                    raw = "a"
                if raw is None:
                    # Timed out: behave as if R was pressed, and count it toward the cap.
                    auto_retries += 1
                    info(f"No answer in {AUTO_RETRY_SECONDS} s; retrying automatically")
                    break
                text = raw.strip().lower() or "r"
                if text in ("r", "retry"):
                    break
                if text in ("i", "ignore") and err.ignore:
                    warn(f"{name} failed and was ignored: {err.reason}")
                    return None
                if text in ("a", "abort"):
                    finish(err)
                print("  Please answer r, " + ("i, " if err.ignore else "") + "or a.")


def run(cmd: list[str], env: dict | None = None) -> subprocess.CompletedProcess:
    """Run a command in the repo root, capturing text output."""
    # Bug fix: on Windows, CreateProcess only auto-appends ".exe", so npm/npx
    # (npm.cmd/npx.cmd shims) raised FileNotFoundError and were reported as
    # "not found on PATH". shutil.which honors PATHEXT and returns the full
    # shim path; fall back to the bare name so genuinely missing tools still
    # hit the FileNotFoundError branch below.
    resolved = shutil.which(cmd[0])
    if resolved:
        cmd = [resolved] + cmd[1:]
    try:
        return subprocess.run(cmd, cwd=ROOT, env=env, capture_output=True, text=True, stdin=subprocess.DEVNULL)
    except FileNotFoundError:
        return subprocess.CompletedProcess(cmd, 127, "", f"{cmd[0]}: not found")


def tail(proc: subprocess.CompletedProcess, lines: int = 12) -> str:
    out = (proc.stdout + "\n" + proc.stderr).strip().splitlines()
    return "\n".join("         " + ln for ln in out[-lines:])


# ── Steps ────────────────────────────────────────────────────


def step_prereqs(args) -> None:
    heading("Step 1: Prerequisites")
    needs = ["git", "node", "npm", "npx"] + (["gh"] if args.publish and not args.skip_release else [])
    for tool in needs:
        res = run([tool, "--version"])
        if res.returncode != 0:
            die("PREREQUISITE", f"{tool} not found on PATH")
        ok(f"{tool} {res.stdout.strip().splitlines()[0]}")
    if args.publish and not args.skip_release:
        if run(["gh", "auth", "status"]).returncode != 0:
            die("PREREQUISITE", "gh is not logged in (run: gh auth login)")
        ok("gh authenticated")
    elif not args.publish and not args.skip_release:
        if run(["gh", "--version"]).returncode != 0:
            warn("gh not found on PATH; a real run would need it for the GitHub release")
    check_tsc()


def ask(prompt: str, default: str, lower: bool = True) -> str:
    """Prompt on a TTY; blank input returns the default."""
    try:
        text = input(f"  {prompt} ").strip()
        return (text.lower() if lower else text) or default
    except EOFError:
        return default


def check_tsc() -> None:
    """Require tsc; install dependencies automatically when missing."""
    res = run(["npx", "tsc", "--version"])
    if res.returncode != 0:
        warn("tsc (TypeScript) not found; installing dependencies")
        cmd = ["npm", "ci"] if (ROOT / "package-lock.json").is_file() else ["npm", "install"]
        inst = run(cmd)
        if inst.returncode != 0:
            print(tail(inst))
            die("PREREQUISITE", f"'{' '.join(cmd)}' failed")
        res = run(["npx", "tsc", "--version"])
        if res.returncode != 0:
            print(tail(res))
            die("PREREQUISITE", "tsc still not found after install")
    ok(f"tsc {res.stdout.strip().splitlines()[0]}")


def step_tokens(args) -> dict:
    """Return which stores will run. Missing token: skip (dry run) or fail (--publish)."""
    heading("Step 2: Store tokens")
    # plan[store] means "publish from this machine"; Open VSX normally does not.
    plan = {}
    for key, var, skipped in (
        ("marketplace", "VSCE_PAT", args.skip_marketplace),
        ("openvsx", "OVSX_PAT", args.skip_openvsx),
    ):
        if skipped:
            info(f"{key}: skipped by flag")
            plan[key] = False
        elif key == "openvsx" and not args.openvsx_local:
            # No token is wanted here: CI publishes with OIDC once the tag reaches GitHub.
            if args.skip_tag:
                warn(f"openvsx: not published, because {CI_WORKFLOW} only runs for a pushed tag")
            else:
                info(f"openvsx: published by {CI_WORKFLOW} after the tag push")
            plan[key] = False
        elif os.environ.get(var, "").strip():
            ok(f"{var} is set ({key})")
            plan[key] = True
        else:
            warn(f"{var} is not set; {key}: upload the .vsix by hand (URL shown after packaging)")
            plan[key] = False
    return plan


def step_dirty(args) -> None:
    """Working-tree check, its own guarded step so Ignore skips only this check."""
    heading("Step 4: Working tree, branch, remote sync")
    dirty = run(["git", "status", "--porcelain"]).stdout.strip()
    if dirty and args.publish:
        n = len(dirty.splitlines())
        info(f"{n} changed path(s); committing and pushing")
        # Release commit messages carry no attribution trailer, here or in the steps below.
        msg = "chore: release prep"
        for cmd in (["git", "add", "-A"], ["git", "commit", "-m", msg]):
            res = run(cmd)
            if res.returncode != 0:
                print(tail(res))
                die("GIT_FAILED", f"'{' '.join(cmd[:2])}' failed")
        ok("committed")
        dirty = ""
    elif dirty and not args.allow_dirty:
        die("TREE_DIRTY", f"working tree is not clean ({len(dirty.splitlines())} changed paths)", ignore=True)
    if dirty:
        warn("tree is dirty; allowed for this dry run (--allow-dirty)")
    else:
        ok("working tree clean")


def step_tree(args) -> None:
    branch = run(["git", "branch", "--show-current"]).stdout.strip()
    if branch != BRANCH:
        die("REMOTE_SYNC", f"on branch '{branch}', expected '{BRANCH}'")
    ok(f"on {BRANCH}")
    if run(["git", "fetch", "origin"]).returncode != 0:
        die("REMOTE_SYNC", "git fetch origin failed")
    counts = run(["git", "rev-list", "--left-right", "--count", f"HEAD...origin/{BRANCH}"]).stdout.split()
    if len(counts) != 2:
        die("REMOTE_SYNC", f"cannot compare HEAD with origin/{BRANCH}")
    ahead, behind = int(counts[0]), int(counts[1])
    if ahead and not behind and args.publish:
        info(f"{ahead} local commit(s) not on origin/{BRANCH}; pushing")
        res = run(["git", "push", "origin", BRANCH])
        if res.returncode != 0:
            print(tail(res))
            die("GIT_FAILED", f"'git push origin {BRANCH}' failed")
        ok(f"pushed {ahead} commit(s) to origin/{BRANCH}")
        return
    if ahead or behind:
        msg = f"not in sync with origin/{BRANCH} (ahead {ahead}, behind {behind})"
        if args.allow_dirty and not args.publish:
            warn(msg + "; allowed for this dry run")
        else:
            die("REMOTE_SYNC", msg)
    else:
        ok(f"in sync with origin/{BRANCH}")


def read_pkg() -> dict:
    return json.loads((ROOT / "package.json").read_text(encoding="utf-8"))


def changelog_version() -> str:
    for line in (ROOT / "CHANGELOG.md").read_text(encoding="utf-8").splitlines():
        m = re.match(r"^##\s+\[?(\d+\.\d+\.\d+[^\]\s]*)\]?", line)
        if m:
            return m.group(1)
    return ""


def release_link(version: str) -> str:
    """The "[saropa.com](...#vX-Y-Z)" link that closes a release's intro line.

    0.x releases live on the 0.x/ archive page. Later majors use the bare page: it holds the
    current major and forwards an anchor to the <N>.x archive once a newer major replaces it."""
    anchor = "v" + re.sub(r"[^0-9A-Za-z]+", "-", version).strip("-")
    page = CHANGELOG_URL + ("0.x/" if version.startswith("0.") else "")
    return f"{LINK_PREFIX}{page}#{anchor})"


def heading_index(lines: list, version: str):
    """Index of the "## " heading of a version, or None. 1.4.0 must not match 1.4.0.1."""
    return next((i for i, ln in enumerate(lines) if re.match(rf"^##\s+\[?{re.escape(version)}(?![\d.])", ln)), None)


def section_end(lines: list, head: int) -> int:
    """Index of the "## " heading after the one at head, or the end of the file."""
    return next((i for i in range(head + 1, len(lines)) if lines[i].startswith("## ")), len(lines))


def split_intro(body: list) -> tuple:
    """Split section lines (heading excluded) into (intro, rest).

    The intro is only the plain paragraph that opens the section: prose further down belongs
    to the entries and must not count as the intro. Leading blanks, rules and link lines are
    skipped so an entry written in the older "link first" layout is still read."""
    start = 0
    while start < len(body) and (not body[start].strip() or body[start].rstrip() == "---" or LINK_LINE.match(body[start])):
        start += 1
    end = start
    while end < len(body) and body[end].strip() and not NOT_PROSE.match(body[end]):
        end += 1
    return body[start:end], body[end:]


def strip_link(intro: list) -> list:
    """The intro lines without the changelog link, so it can be moved or rewritten."""
    return [INLINE_LINK.sub("", ln) for ln in intro]


def entry_parts(lines: list, version: str):
    """(intro, rest) of a version's entry without its link, or None without a heading."""
    head = heading_index(lines, version)
    if head is None:
        return None
    intro, rest = split_intro(lines[head + 1:section_end(lines, head)])
    return strip_link(intro), [ln for ln in rest if not LINK_LINE.match(ln)]


def ensure_release_link(lines: list, version: str) -> bool:
    """Make the top of the version's entry exactly: blank, intro ending in the link, blank.
    True if lines changed. Without an intro it is blank, link, blank; release_problem()
    stops a release in that state, so this never has to invent one.

    Idempotent, so a retried step cannot add it twice. Extra or missing blank lines and a link
    copied from another entry are replaced: a wrong anchor would otherwise ship. A link on its
    own line, above or below the intro, moves to the end of the intro. The blank after the
    intro is required because saropa.com's Markdown renderer does not let a list interrupt a
    paragraph."""
    head = heading_index(lines, version)
    if head is None:
        return False

    def skip(i: int) -> int:
        """Step over blank lines and link-only lines, which are rebuilt below."""
        while i < len(lines) and (not lines[i].strip() or LINK_LINE.match(lines[i])):
            i += 1
        return i

    first = skip(head + 1)
    last = first
    # The intro paragraph, kept word for word apart from the link.
    while last < len(lines) and lines[last].strip() and not NOT_PROSE.match(lines[last]):
        last += 1
    end = skip(last)
    # Any link already inline is removed first, then the right one is appended to the last line.
    intro = strip_link(lines[first:last])
    if intro:
        intro[-1] = f"{intro[-1].rstrip()} {release_link(version)}"
    block = [""] + (intro or [release_link(version)]) + [""]
    if lines[head + 1:end] == block:
        return False
    lines[head + 1:end] = block
    return True


def rule_above(lines: list, head: int) -> None:
    """Make the lines above the heading at index head exactly: blank, "---", blank.

    Rebuilding the whole gap means a rule is never doubled or missing, whatever the edit
    before it left there."""
    start = head
    while start > 0 and (not lines[start - 1].strip() or lines[start - 1].rstrip() == "---"):
        start -= 1
    lines[start:head] = ["", "---", ""]


def rule_around(lines: list, head: int) -> None:
    """Set the rules above the section at index head and above the section after it."""
    after = next((i for i in range(head + 1, len(lines)) if lines[i].startswith("## ")), None)
    # The later heading first: editing above head would shift its index.
    if after is not None:
        rule_above(lines, after)
    rule_above(lines, head)


def entry_group(entry: str) -> str:
    """Group for a bullet that sits under none of the GROUPS headings, from its label.

    Only "Added:", "Fixed:" and "Internal:" name their own group; changes, removals and
    unlabeled bullets are all updates."""
    m = re.match(r"[-*]\s+(Added|Fixed|Internal):", entry)
    return m.group(1) if m else "Updated"


def parse_section(body: list) -> tuple:
    """Split the lines of a release section (heading and link excluded) into (intro, groups).

    intro is the prose that belongs to no bullet; groups maps each GROUPS name to its entry
    lines. A bullet keeps its continuation and nested lines, so it moves as one unit. A
    "### " heading naming one of GROUPS decides the group of the bullets under it,
    "### Changed" and "### Removed" mean Updated, and under any other heading (or none) the
    bullet's own label decides. An "Internal:" label wins over any heading."""
    intro, groups = [], {name: [] for name in GROUPS}
    forced = None  # group set by the current "### " heading
    entry = None  # list the current bullet was added to; None between bullets
    gap = False  # a blank line was seen since the last text line
    for line in body:
        # A column-0 "---" separates sections and is not content (see rule_above).
        if not line.strip() or line.rstrip() == "---":
            gap = True
            continue
        title = re.match(r"###\s+(.+?)\s*$", line)
        if title:
            name = title.group(1).capitalize()
            forced = "Updated" if name in ("Changed", "Removed") else name if name in GROUPS else None
            entry, gap = None, False
            continue
        if re.match(r"[-*]\s", line):
            label = entry_group(line)
            # "Internal:" is explicit: a heading must not pull it into a user-facing group.
            entry = groups[label if label == "Internal" else forced or label]
            entry.append(line)
        elif entry is not None and (line[0] in " \t" or not gap):
            # Indented text belongs to the bullet even after a blank line; unindented text
            # only when it directly continues the line above.
            if gap:
                entry.append("")
            entry.append(line)
        else:
            if gap and intro:
                intro.append("")
            intro.append(line)
            entry = None
        gap = False
    return intro, groups


def render_section(*parts: tuple) -> list:
    """Lines of a section body from one or more parse_section() results, merged group by
    group (earlier parts first), so each "### " heading appears once.

    Every block ends with a blank line, which keeps a blank line around each heading."""
    out = []
    for intro, _ in parts:
        if intro:
            out += intro + [""]
    for name in GROUPS:
        entries = [line for _, groups in parts for line in groups[name]]
        if entries:
            out += [f"### {name}", ""] + entries + [""]
    return out


def link_release(args, version: str) -> None:
    """Add or correct the saropa.com link for the version being released.

    sync_to_changelog calls it before its own commit. step_version calls it again as the
    catch-all (a hand-written heading that already matches package.json), where step_push
    commits the change. A dry run only announces it."""
    path = ROOT / "CHANGELOG.md"
    lines = path.read_text(encoding="utf-8").splitlines()
    if not ensure_release_link(lines, version):
        return
    if not args.publish:
        warn(f"CHANGELOG {version} has no correct saropa.com link; a real run writes it")
        return
    # newline="\n": the Windows default would rewrite the whole file with CRLF.
    path.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
    ok(f"wrote the saropa.com link in the CHANGELOG {version} intro")


def next_version(version: str) -> str:
    """Next minor: major.minor+1.0."""
    major, minor = (int(x) for x in version.split(".")[:2])
    return f"{major}.{minor + 1}.0"


def _vtuple(version: str) -> tuple:
    return tuple(int(x) for x in re.findall(r"\d+", version)[:3])


def sync_to_changelog(args, version: str) -> str:
    """No Unreleased section: if the top CHANGELOG heading is newer than package.json
    (heading written by hand), bump package.json to it and commit."""
    top = changelog_version()
    if not top or not version or _vtuple(top) <= _vtuple(version):
        return version
    if not args.publish:
        warn(f"CHANGELOG top heading {top} is ahead of package.json {version}; a real run bumps package.json to {top}")
        return top
    # Before the commit below: linking afterwards made step_push create a second "chore: release".
    link_release(args, top)
    cmds = [
        ["npm", "version", top, "--no-git-tag-version"],
        ["git", "add", "-A"],
        ["git", "commit", "-m", f"chore: release {top}"],
    ]
    for cmd in cmds:
        res = run(cmd)
        if res.returncode != 0:
            print(tail(res))
            die("GIT_FAILED", f"'{' '.join(cmd[:3])}' failed")
    ok(f"package.json bumped {version} -> {top} to match CHANGELOG; committed")
    return top


def release_target(version: str) -> str:
    """The version an Unreleased section is published as: the next minor with no tag yet.

    Skipping used tags here, before anything is written, avoids committing an entry under a
    version that has already been released."""
    target = next_version(version)
    while tag_exists(f"v{target}"):
        target = next_version(target)
    return target


def commit_bullets(version: str) -> list:
    """Bullets made from the commit subjects since the version's tag (release-bookkeeping
    commits excluded), labeled by commit type so parse_section() can group them."""
    old_tag = f"v{version}"
    # Only a local tag gives a reliable commit range; an origin-only tag cannot be diffed.
    if not run(["git", "tag", "-l", old_tag]).stdout.strip():
        die("TAG_EXISTS", f"git tag {old_tag} exists on origin but not locally; run: git fetch --tags")
    bullets = []
    for subject in run(["git", "log", f"{old_tag}..HEAD", "--pretty=%s"]).stdout.splitlines():
        note = subject.strip()
        if not note or note.startswith("chore: release"):
            continue
        # "feat(scope)!: x" is Added, "fix: x" is Fixed, "ci: x" is Internal (see
        # COMMIT_GROUPS); the label matches the group.
        group = next((g for kind, g in COMMIT_GROUPS if re.match(rf"{kind}(\([^)]*\))?!?:", note)), "Updated")
        bullets.append(f"- {'Changed' if group == 'Updated' else group}: {note}")
    return bullets


def needs_commit_notes(lines: list, version: str, target: str, groups: dict) -> bool:
    """True when the release has an intro but no entries anywhere and the current version is
    already tagged, so the entries have to come from git log."""
    if any(groups.values()):
        return False
    parts = entry_parts(lines, target)
    if parts is not None and any(parse_section(parts[1])[1].values()):
        return False
    return tag_exists(f"v{version}")


def release_problem(version: str):
    """Why the CHANGELOG cannot be released as it stands: (exit code name, reason) or None.

    Read-only: it runs before the first step that commits, pushes or writes, so a refusal
    leaves the repo exactly as it was."""
    lines = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8").splitlines()
    start = next((i for i, ln in enumerate(lines) if re.match(r"^##\s+\[?unreleased", ln, re.I)), None)
    if start is not None:
        intro, rest = split_intro(lines[start + 1:section_end(lines, start)])
        stray, groups = parse_section(rest)
        if intro or stray or any(groups.values()):
            # A second paragraph would land between the link and the groups.
            if stray:
                return ("INTRO_MISSING", "CHANGELOG.md '## Unreleased' has text that is neither the intro nor a bullet: "
                        "keep one intro paragraph above the ### groups and make every other line a bullet")
            target = release_target(version)
            existing = entry_parts(lines, target)
            have = bool(existing and existing[0])
            # Two intros cannot be merged into one sentence by a script.
            if intro and have:
                return ("INTRO_MISSING", f"CHANGELOG.md has an intro under both '## Unreleased' and '## {target}': keep one")
            if not intro and not have:
                return ("INTRO_MISSING", "CHANGELOG.md has no release intro: write one very short sentence under "
                        "'## Unreleased', above the ### groups")
            if needs_commit_notes(lines, version, target, groups):
                commit_bullets(version)  # fails now, not mid-release, if the local tag is missing
            return None
    # No Unreleased content: the release is the entry already headed in the CHANGELOG.
    top = changelog_version()
    entry = top if top and version and _vtuple(top) > _vtuple(version) else version
    if tag_exists(f"v{entry}"):
        return ("TAG_EXISTS", f"git tag v{entry} already exists: to release again, add '## Unreleased' to CHANGELOG.md "
                "with a one-sentence intro above the ### groups")
    parts = entry_parts(lines, entry)
    # A missing heading is a version mismatch, which step_version reports itself.
    if parts is not None and not parts[0]:
        return ("INTRO_MISSING", f"CHANGELOG.md '## {entry}' has no release intro: write one very short sentence "
                "directly below the heading, above the ### groups (the saropa.com link goes at the end of that line)")
    return None


def step_intro(args) -> None:
    """Refuse a release without an intro before step_dirty, the first step that commits.

    A dry run releases nothing, so it only warns."""
    heading("Step 3: Release intro")
    problem = release_problem(read_pkg().get("version", ""))
    if problem is None:
        ok("the release has its intro")
    elif args.publish:
        die(*problem)
    else:
        warn(f"a real run would stop here: {problem[1]}")


def fold_unreleased(args, version: str) -> str:
    """Turn '## Unreleased' into the newest entry; return the version to publish.

    The package.json version is bumped to the next free minor (n.m+1.0) via npm
    version. The intro paragraph, ending in the saropa.com link, goes above the bullets,
    grouped under "### Added", "### Fixed", "### Updated" and "### Internal". If the target
    entry already exists, the two are merged group by group. A real run commits (step_push
    pushes).
    """
    path = ROOT / "CHANGELOG.md"
    lines = path.read_text(encoding="utf-8").splitlines()
    start = next((i for i, ln in enumerate(lines) if re.match(r"^##\s+\[?unreleased", ln, re.I)), None)
    if start is None:
        return sync_to_changelog(args, version)
    end = section_end(lines, start)
    # The intro is taken off first so it is never parsed into the bullet groups.
    intro, body_lines = split_intro(lines[start + 1:end])
    # Parsing drops blank lines, "---" rules and empty "### " headings, so a section holding
    # only those has nothing to release.
    pending = parse_section(body_lines)
    has_content = bool(intro or pending[0] or any(pending[1].values()))
    rest = lines[:start] + lines[end:]
    target = release_target(version) if has_content else version
    if has_content:
        # Read before the entry is created or changed, so it sees the file as written.
        if needs_commit_notes(rest, version, target, pending[1]):
            pending = (pending[0], parse_section(commit_bullets(version))[1])
        head = heading_index(rest, target)
        if head is None:
            head = start
            rest[head:head] = [f"## {target}", ""]
        # release_problem() guarantees the entry has no intro of its own in this case.
        if intro:
            rest[head + 1:head + 1] = ["", *intro, ""]
        # Intro and link first, so the entries land below them.
        ensure_release_link(rest, target)
        # The body starts after the line ending in the link and the blank line below it. The
        # link shares that line with the intro, so it is found by its end, not as a whole line.
        body = next(i for i in range(head + 1, len(rest)) if rest[i].endswith(release_link(target))) + 2
        after = section_end(rest, head)
        merged = render_section(pending, parse_section(rest[body:after]))
        # The last section of the file must not end in a blank line.
        if after == len(rest):
            merged.pop()
        rest[body:after] = merged
        # The removed section took its closing rule with it, and the rebuilt body has none.
        rule_around(rest, head)
    elif start < len(rest):
        # Nothing to fold: only the gap left by the removed section needs tidying.
        rule_above(rest, start)
    if not args.publish:
        warn(f"CHANGELOG has an Unreleased section; a real run publishes it as {target}")
        return target
    # newline="\n" keeps the file LF on Windows (see link_release).
    path.write_text("\n".join(rest) + "\n", encoding="utf-8", newline="\n")
    cmds = []
    if target != version:
        cmds.append(["npm", "version", target, "--no-git-tag-version"])
    cmds += [
        ["git", "add", "-A"],
        ["git", "commit", "-m", f"chore: release {target}"],
    ]
    for cmd in cmds:
        res = run(cmd)
        if res.returncode != 0:
            print(tail(res))
            die("GIT_FAILED", f"'{' '.join(cmd[:3])}' failed")
    ok(f"Unreleased published as {target}" + (f" (bumped from {version})" if target != version else "") + "; committed")
    return target


def step_version(args) -> str:
    heading("Step 5: Version, CHANGELOG, tag")
    version = read_pkg().get("version", "")
    version = fold_unreleased(args, version)
    top = changelog_version() if args.publish else version  # dry run only announces the fold
    if not version or version != top:
        die("VERSION_MISMATCH", f"package.json version '{version}' != top CHANGELOG heading '{top}'")
    ok(f"package.json and CHANGELOG agree on {version}")
    tag = f"v{version}"
    released = tag_exists(tag)
    # Rolling forward from git log alone would publish an entry with no intro, so an already
    # released version stops here (step_intro catches it first in a normal run).
    if released:
        message = f"git tag {tag} already exists: add '## Unreleased' with an intro to release again"
        if args.publish:
            die("TAG_EXISTS", message)
        warn(message)
    # After the version is final, so it gets its own anchor.
    link_release(args, version)
    if not released:
        ok(f"tag {tag} does not exist")
    return version


def tag_exists(tag: str) -> bool:
    """True when the tag exists locally or on origin."""
    if run(["git", "tag", "-l", tag]).stdout.strip():
        return True
    remote = run(["git", "ls-remote", "--tags", "origin", tag])
    return remote.returncode == 0 and bool(remote.stdout.strip())


def step_push(args, version: str) -> None:
    """Real run: commit anything left by the version step, then push local commits.

    Separate from step_version so a Retry after a failed push never bumps or folds twice."""
    if not args.publish:
        return
    if run(["git", "status", "--porcelain"]).stdout.strip():
        msg = f"chore: release {version}"
        for cmd in (["git", "add", "-A"], ["git", "commit", "-m", msg]):
            res = run(cmd)
            if res.returncode != 0:
                print(tail(res))
                die("GIT_FAILED", f"'{' '.join(cmd[:2])}' failed")
    count = run(["git", "rev-list", "--count", f"origin/{BRANCH}..HEAD"])
    if count.returncode != 0:
        print(tail(count))
        die("GIT_FAILED", f"cannot count commits ahead of origin/{BRANCH}")
    ahead = count.stdout.strip()
    if ahead not in ("", "0"):
        res = run(["git", "push", "origin", BRANCH])
        if res.returncode != 0:
            print(tail(res))
            die("GIT_FAILED", f"'git push origin {BRANCH}' failed")
        ok(f"pushed {ahead} release commit(s) to origin/{BRANCH}")


def png_size(path: Path) -> tuple[int, int]:
    head = path.read_bytes()[:24]
    if head[:8] != b"\x89PNG\r\n\x1a\n":
        return (0, 0)
    return struct.unpack(">II", head[16:24])


def url_errors() -> list:
    """One message per non-Saropa URL in the published text files.

    CHANGELOG_HISTORY.md is not packaged, but the packaged changelog links to it."""
    url_re = re.compile(r"https?://[^\s\"')>\]]+")
    errors = []
    for name in ("package.json", "README.md", "CHANGELOG.md", "CHANGELOG_HISTORY.md"):
        for url in url_re.findall((ROOT / name).read_text(encoding="utf-8")):
            if not any(a in url for a in ALLOWED_URLS):
                errors.append(f"{name} has a non-Saropa URL: {url}")
    return errors


def step_store_checks() -> None:
    heading("Step 6: Store metadata checks")
    pkg = read_pkg()
    errors = []
    pub = pkg.get("publisher", "")
    if not pub or pub == "local":
        errors.append(f"publisher is '{pub}'")
    repo = pkg.get("repository")
    if not (isinstance(repo, dict) and repo.get("url")) and not isinstance(repo, str):
        errors.append("repository missing")
    for key in ("license", "description"):
        if not pkg.get(key):
            errors.append(f"{key} missing")
    for key in ("keywords", "categories"):
        if not pkg.get(key):
            errors.append(f"{key} missing or empty")
    icon = pkg.get("icon", "")
    if not icon.lower().endswith(".png") or not (ROOT / icon).is_file():
        errors.append(f"icon is not an existing PNG ({icon})")
    else:
        w, h = png_size(ROOT / icon)
        if w < 128 or h < 128:
            errors.append(f"icon is {w}x{h}, needs at least 128x128")
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    for target in re.findall(r"!\[[^\]]*\]\(([^)\s]+)", readme) + re.findall(r"<img[^>]+src=[\"']([^\"']+)", readme):
        if not re.match(r"(https?:|data:)", target):
            errors.append(f"README has a relative image: {target}")
    errors += url_errors()
    if errors:
        for e in errors:
            fail(e)
        die("STORE_CHECK_FAILED", f"{len(errors)} store check(s) failed; first: {errors[0]}", ignore=True)
    ok(f"publisher {pub}, license, description, keywords, categories, icon {w}x{h}")
    ok("README has no relative images; no non-Saropa URLs")


def step_build() -> None:
    heading("Step 7: Manifest check and compile")
    for label, cmd in (
        ("manifest check", ["node", "scripts/checks/check_manifest.js"]),
        ("npm run compile", ["npm", "run", "compile"]),
    ):
        res = run(cmd)
        if res.returncode != 0:
            print(tail(res))
            die("BUILD_FAILED", f"{label} failed")
        ok(f"{label} passed")


def step_package(version: str, log_lines: int = 12) -> Path:
    heading("Step 8: Package .vsix")
    res = run(["npm", "run", "package"])
    vsix = ROOT / f"claude-chat-explorer-{version}.vsix"
    if res.returncode != 0 or not vsix.is_file():
        print(tail(res, log_lines))
        die("PACKAGE_FAILED", "npm run package did not produce the .vsix")
    ok(f"created {vsix.name} ({vsix.stat().st_size / 1024:.0f} KB)")
    names = [n.lower() for n in zipfile.ZipFile(vsix).namelist()]
    missing = [src for inner, src in REQUIRED_IN_VSIX.items() if inner not in names]
    bad = [n for n in names if n.startswith(FORBIDDEN_IN_VSIX)]
    if missing:
        die("CONTENT_FAILED", f".vsix is missing: {', '.join(missing)}")
    if bad:
        die("CONTENT_FAILED", f".vsix contains forbidden paths, e.g. {bad[0]}")
    ok(f"{len(names)} files; required files present; plans/, scripts/, src/ absent")
    return vsix


def extract_notes(version: str) -> str:
    out, on = [], False
    for line in (ROOT / "CHANGELOG.md").read_text(encoding="utf-8").splitlines():
        if re.match(rf"^##\s+\[?{re.escape(version)}(?![\d.])\]?", line):
            on = True
        elif on and line.startswith("## "):
            break
        elif on:
            out.append(line)
    notes = "\n".join(out).strip()
    # The saropa.com line alone is not release notes: keep the link, but name the release.
    if not any(ln.strip() and not LINK_LINE.match(ln) for ln in out):
        return f"Release {version}\n\n{notes}".strip()
    return notes


def store_publish(label: str, cmd: list[str]) -> None:
    info(f"Publishing to {label}...")
    res = run(cmd)
    if res.returncode != 0:
        print(tail(res))
        die("PUBLISH_FAILED", f"{label} publish failed")
    ok(f"published to {label}")


def manual_urls(plan: dict, args, vsix: Path) -> None:
    """Print upload pages for stores skipped for lack of a token."""
    pub = read_pkg().get("publisher", "")
    pages = (
        ("marketplace", args.skip_marketplace, f"https://marketplace.visualstudio.com/manage/publishers/{pub}"),
        # Without --openvsx-local, CI does the upload, so asking for a manual one would be wrong.
        ("openvsx", args.skip_openvsx or not args.openvsx_local, "https://open-vsx.org/user-settings/extensions"),
    )
    for key, skipped, url in pages:
        if not plan[key] and not skipped:
            info(f"{key}: upload {vsix} at {url}")
            MANUAL.append((key, url, vsix))


def step_publish(args, plan: dict, version: str, vsix: Path) -> None:
    tag = f"v{version}"
    heading("Step 9: Publish" if args.publish else "Step 9: Publish (dry run, nothing sent)")
    cmds = []
    manual_urls(plan, args, vsix)
    if plan["marketplace"] or not args.publish:
        cmds.append(("VS Code Marketplace", not args.skip_marketplace, ["npx", "@vscode/vsce", "publish", "--packagePath", str(vsix)], plan["marketplace"]))
    # The local upload is the fallback only; a dry run lists it only when it was asked for.
    if plan["openvsx"] or (not args.publish and args.openvsx_local):
        cmds.append(("Open VSX", not args.skip_openvsx, [*OVSX_PUBLISH, str(vsix)], plan["openvsx"]))
    for label, wanted, cmd, has_token in cmds:
        if not args.publish:
            note = "" if has_token else " (token not set: would be skipped)"
            if wanted:
                info(f"would run: {' '.join(cmd)}{note}")
            continue
        store_publish(label, cmd)  # tokens are read from VSCE_PAT / OVSX_PAT by the tools
    if not args.skip_tag:
        steps = [["git", "tag", "-a", tag, "-m", f"Release {version}"], ["git", "push", "origin", tag]]
        for cmd in steps:
            if not args.publish:
                info(f"would run: {' '.join(cmd)}")
            elif run(cmd).returncode != 0:
                die("GIT_FAILED", f"'{' '.join(cmd)}' failed")
        if args.publish:
            ok(f"tag {tag} created and pushed")
        # --skip-openvsx cannot reach this branch: main() requires --skip-tag with it.
        verb = "started" if args.publish else "would start"
        info(f"the tag push {verb} the Open VSX publish; check it at {workflow_url()}")
    if args.skip_release or args.skip_tag:
        info("GitHub release: skipped" + (" (needs the tag)" if args.skip_tag and not args.skip_release else ""))
        return
    release = ["gh", "release", "create", tag, str(vsix), "--title", tag, "--notes-file", "<changelog entry>"]
    if not args.publish:
        info(f"would run: {' '.join(release)}")
        info(f"release notes: {len(extract_notes(version).splitlines())} lines from the {version} CHANGELOG entry")
        return
    with tempfile.NamedTemporaryFile("w", suffix=".md", delete=False, encoding="utf-8") as f:
        f.write(extract_notes(version))
    release[-1] = f.name
    try:
        res = run(release)
    finally:
        os.unlink(f.name)
    if res.returncode != 0:
        print(tail(res))
        die("RELEASE_FAILED", "gh release create failed")
    ok(f"GitHub release {tag} created")


def workflow_url() -> str:
    """The release workflow's page, derived from package.json so the repo is named only there."""
    repo = read_pkg()["repository"]["url"].removesuffix(".git")
    return f"{repo}/actions/workflows/{CI_WORKFLOW}"


def ci_build(tag: str, source: str | None = None) -> None:
    """CI only: package the .vsix from the checked-out tag. Publishes nothing.

    `source` is a separate checkout of the tag, so this script can be newer than the tagged
    one (a tag made before the CI modes, or before a fix to them). Everything that goes into
    the .vsix, including the npm scripts that build and check it, comes from that checkout.

    The tag must name the package.json version: a hand-made or moved tag would otherwise
    publish a version other than the one the tag promises."""
    global ROOT
    if source is not None:
        # read_pkg, run and step_package all work from ROOT, so repointing it moves the build.
        ROOT = Path(source).resolve()
        if not (ROOT / "package.json").is_file():
            die("PREREQUISITE", f"no package.json in {ROOT}")
    version = read_pkg().get("version", "")
    if tag != f"v{version}":
        die("VERSION_MISMATCH", f"tag '{tag}' does not match package.json version '{version}'")
    ok(f"tag {tag} matches package.json")
    # Same packaging and content checks as a local release.
    step_package(version, CI_LOG_LINES)


def ci_openvsx(vsix: str) -> None:
    """CI only: publish an already built .vsix to Open VSX with trusted publishing.

    Needs the job permission "id-token: write"; ovsx exchanges the workflow's OIDC ID token
    for a short-lived publishing token."""
    # Absolute, because run() executes in the repo root whatever the caller's directory was.
    path = Path(vsix).resolve()
    if not path.is_file():
        die("PACKAGE_FAILED", f"no .vsix at {path}")
    # A stored token takes precedence over OIDC in ovsx, so any inherited one is removed.
    env = {k: v for k, v in os.environ.items() if k != "OVSX_PAT"}
    # --trusted-publishing makes a missing ID token an error instead of a token prompt.
    res = run([*OVSX_PUBLISH, "--trusted-publishing", str(path)], env)
    # Printed on success too: the log is the only record of "published" versus "skipped".
    print(tail(res, CI_LOG_LINES))
    if res.returncode != 0:
        die("PUBLISH_FAILED", "Open VSX publish failed")
    ok("Open VSX publish finished")


def main() -> None:
    global _color
    ap = argparse.ArgumentParser(description="Preflight, build, package and (with --publish) publish.")
    ap.add_argument("--dry-run", action="store_true", help="Preflight, build and package only; send nothing.")
    ap.add_argument("--skip-marketplace", action="store_true", help="Skip the VS Code Marketplace.")
    ap.add_argument("--skip-openvsx", action="store_true", help="Skip Open VSX (needs --skip-tag).")
    ap.add_argument("--openvsx-local", action="store_true", help="Also publish to Open VSX from here with OVSX_PAT (fallback).")
    ap.add_argument("--skip-tag", action="store_true", help="Do not create or push the git tag (also skips the release).")
    ap.add_argument("--skip-release", action="store_true", help="Do not create the GitHub release.")
    ap.add_argument("--allow-dirty", action="store_true", help="Dry run only: tolerate a dirty or unsynced tree.")
    ap.add_argument("--no-color", action="store_true", help="Plain output.")
    # The two CI modes run in separate jobs with different permissions, so never together.
    ci = ap.add_mutually_exclusive_group()
    ci.add_argument("--ci-build", metavar="TAG", help=f"{CI_WORKFLOW} only: package the .vsix for TAG.")
    ci.add_argument("--ci-openvsx", metavar="VSIX", help=f"{CI_WORKFLOW} only: publish VSIX with trusted publishing.")
    ap.add_argument("--ci-source", metavar="DIR", help="With --ci-build: the checkout of the tag to package.")
    args = ap.parse_args()
    args.publish = not args.dry_run
    if args.no_color:
        _color = False
    # Without --ci-build the flag would be ignored and a real publish would start.
    if args.ci_source is not None and args.ci_build is None:
        ap.error("--ci-source needs --ci-build")
    # CI modes return before the release flow: they must never commit, push, tag or release.
    # "is not None": an empty value must fail its check, not fall through to a real publish.
    if args.ci_build is not None or args.ci_openvsx is not None:
        try:
            if args.ci_build is not None:
                ci_build(args.ci_build, args.ci_source)
            else:
                ci_openvsx(args.ci_openvsx)
        except StepFailed as err:
            finish(err)
        return
    # Refused rather than ignored: pushing the tag would publish to Open VSX anyway.
    if args.skip_openvsx and not args.skip_tag:
        try:
            die("PREREQUISITE", f"--skip-openvsx needs --skip-tag: the tag push starts {CI_WORKFLOW}, which publishes to Open VSX")
        except StepFailed as err:
            finish(err)
    if args.allow_dirty and not args.dry_run:
        try:
            die("PREREQUISITE", "--allow-dirty only works with --dry-run")
        except StepFailed as err:
            finish(err)
    print(f"Saropa Chats publish: {'PUBLISH' if args.publish else 'DRY RUN (nothing will be published)'}")
    try:
        guarded("Prerequisites", step_prereqs, args)
        plan = step_tokens(args)
        # Must stay ahead of "Working tree": that step commits, and the next one pushes.
        guarded("Release intro", step_intro, args)
        guarded("Working tree", step_dirty, args)
        guarded("Branch and remote sync", step_tree, args)
        version = guarded("Version and CHANGELOG", step_version, args)
        guarded("Push release commit", step_push, args, version)
        guarded("Store metadata checks", step_store_checks)
        guarded("Manifest check and compile", step_build)
        vsix = guarded("Package .vsix", step_package, version)
        step_publish(args, plan, version, vsix)
    except StepFailed as err:
        finish(err)
    heading("Done")
    if MANUAL:
        print("  UPLOAD BY HAND:")
        for key, url, vsix in MANUAL:
            print(f"    {key}: {url}\n      file: {vsix}")
    ok("published" if args.publish else "dry run complete; nothing was published, tagged or released")


if __name__ == "__main__":
    main()
