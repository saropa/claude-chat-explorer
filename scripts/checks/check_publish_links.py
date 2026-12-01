#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Tests for the CHANGELOG intro, link and grouping handling in scripts/publish.py.

Run by check_changelog_links.js. Every file write goes to a temporary directory and every
external command is faked, so nothing in the repo or in git is touched.
"""
import argparse
import contextlib
import io
import os
import subprocess
import sys
import tempfile
from pathlib import Path

# No __pycache__ in the project tree: the import below is a one-off.
sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import publish  # noqa: E402  (importable because main() is guarded)

PAGE = "https://saropa.com/developers/saropa-chats/changelog/"
REAL = argparse.Namespace(publish=True)
DRY = argparse.Namespace(publish=False)
errors = []


def check(name: str, ok: bool) -> None:
    """Record a failed expectation; all are reported together at the end."""
    if not ok:
        errors.append(name)


def link(anchor: str, archive: str = "") -> str:
    """The expected line, spelled out here so a change in publish.py's format is caught."""
    return f"[saropa.com]({PAGE}{archive}#{anchor})"


def opening(intro: str, anchor: str, archive: str = "") -> str:
    """A release's first line: the intro with its link on the same line (the required layout)."""
    return f"{intro} {link(anchor, archive)}"


def ensured(lines: list, version: str) -> tuple:
    """Run ensure_release_link on a copy; return (changed, result)."""
    out = list(lines)
    return publish.ensure_release_link(out, version), out


def pure_functions() -> None:
    """release_link and ensure_release_link, which only handle strings."""
    check("1.x link uses the bare page", publish.release_link("1.3.0") == link("v1-3-0"))
    check("0.x link uses the archive page", publish.release_link("0.49.0") == link("v0-49-0", "0.x/"))
    check("pre-release anchor", publish.release_link("2.0.0-rc.1") == link("v2-0-0-rc-1"))

    # Without an intro the layout is: heading, blank, link, blank, then the entry.
    want = ["## 1.4.0", "", link("v1-4-0"), "", "- a"]
    for name, start in (
        ("link added", ["## 1.4.0", "- a"]),
        ("blank before the list replaced", ["## 1.4.0", "", "- a"]),
        ("missing blank before the link added", ["## 1.4.0", link("v1-4-0"), "", "- a"]),
        ("doubled blank before the link collapsed", ["## 1.4.0", "", "", link("v1-4-0"), "", "- a"]),
        ("missing blank after the link added", ["## 1.4.0", "", link("v1-4-0"), "- a"]),
        ("copied link of another version corrected", ["## 1.4.0", "", link("v1-3-0"), "", "- a"]),
        ("duplicate link collapsed", ["## 1.4.0", "", link("v1-4-0"), "", link("v1-4-0"), "", "- a"]),
    ):
        changed, out = ensured(start, "1.4.0")
        check(name, changed and out == want)
    # With an intro the layout is: heading, blank, intro and link on one line, blank, entry.
    full = ["## 1.4.0", "", opening("Intro.", "v1-4-0"), "", "- a"]
    for name, start in (
        ("intro: link appended to it", ["## 1.4.0", "", "Intro.", "", "- a"]),
        ("intro: older link-first layout joined", ["## 1.4.0", "", link("v1-4-0"), "", "Intro.", "", "- a"]),
        ("intro: older two-line layout joined", ["## 1.4.0", "", "Intro.", "", link("v1-4-0"), "", "- a"]),
        ("intro: blanks added", ["## 1.4.0", "Intro.", link("v1-4-0"), "- a"]),
        ("intro: inline link of another version corrected", ["## 1.4.0", "", opening("Intro.", "v1-3-0"), "", "- a"]),
        ("intro: repeated link collapsed", ["## 1.4.0", "", opening("Intro.", "v1-4-0"), "", link("v1-4-0"), "", "- a"]),
    ):
        changed, out = ensured(start, "1.4.0")
        check(name, changed and out == full)
    wrapped = ensured(["## 1.4.0", "", "Intro", "wrapped.", "", "- a"], "1.4.0")[1]
    check("intro: link ends the last line of a wrapped intro", wrapped[2:4] == ["Intro", opening("wrapped.", "v1-4-0")])
    other = "See [saropa.com](https://saropa.com/)"
    check("intro: a link to another page is kept", ensured(["## 1.4.0", "", other], "1.4.0")[1][2] == opening(other, "v1-4-0"))
    check("intro: correct entry is left alone", ensured(full, "1.4.0") == (False, full))
    check("a bullet is not an intro", publish.split_intro(["", "- a"])[0] == [])
    check("prose below a group is not an intro", publish.split_intro(["", "### Added", "", "text"])[0] == [])
    check("correct entry is left alone", ensured(want, "1.4.0") == (False, want))
    check("bracketed heading", ensured(["## [1.4.0]", "- a"], "1.4.0")[1][2] == link("v1-4-0"))
    check("1.4.0 does not match 11.4.0 or 1.4.0.1", not ensured(["## 11.4.0", "## 1.4.0.1"], "1.4.0")[0])
    text_after = f"{link('v1-4-0')} has the details"
    check("a line with text after the link is kept", ensured(["## 1.4.0", text_after], "1.4.0")[1][2].startswith(text_after))


@contextlib.contextmanager
def sandbox(changelog: str, version: str, tags: tuple = ()):
    """Point publish.py at a temporary CHANGELOG with git and npm faked.

    Yields (path, commits): the CHANGELOG path and, per commit, the CHANGELOG as it was
    committed. "Dirty" means the file differs from the last commit."""
    saved = (publish.ROOT, publish.run, publish.read_pkg, publish.tag_exists)
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "CHANGELOG.md"
        path.write_bytes(changelog.encode("utf-8"))
        commits, state = [], {"clean": changelog, "version": version}

        def fake_run(cmd, env=None):
            out = ""
            if cmd[:2] == ["npm", "version"]:
                state["version"] = cmd[2]
            elif cmd[:2] == ["git", "commit"]:
                state["clean"] = path.read_text(encoding="utf-8")
                commits.append(state["clean"])
            elif cmd[:2] == ["git", "status"]:
                out = "" if path.read_text(encoding="utf-8") == state["clean"] else " M CHANGELOG.md"
            elif cmd[:2] == ["git", "tag"]:
                out = cmd[-1] if cmd[-1] in tags else ""
            elif cmd[:2] == ["git", "log"]:
                out = "fix: something"
            elif cmd[:2] == ["git", "rev-list"]:
                out = "0"
            return subprocess.CompletedProcess(cmd, 0, out, "")

        publish.ROOT = Path(tmp)
        publish.run = fake_run
        publish.read_pkg = lambda: {"version": state["version"]}
        publish.tag_exists = lambda tag: tag in tags
        try:
            # The steps print progress; only this check's own result belongs in the output.
            with contextlib.redirect_stdout(io.StringIO()):
                yield path, commits
        finally:
            publish.ROOT, publish.run, publish.read_pkg, publish.tag_exists = saved


def release(args, changelog: str, version: str, tags: tuple = ()) -> tuple:
    """Run the intro, version and push steps in main()'s order; return (file bytes, commits, version)."""
    with sandbox(changelog, version, tags) as (path, commits):
        publish.step_intro(args)
        final = publish.step_version(args)
        publish.step_push(args, final)
        return path.read_bytes(), commits, final


def release_steps() -> None:
    """Every way a release heading is made: one commit, linked, LF endings."""
    old = f"## 1.3.0\n\n{opening('Old.', 'v1-3-0')}\n\n- old\n"
    # first: the line expected right after the link (a hand-written heading is not regrouped).
    for name, text, tags, expected, first in (
        ("hand-written heading ahead of package.json", f"# C\n\n## 1.4.0\n\nI.\n\n- new\n\n{old}", (), "1.4.0", "- new"),
        ("folded Unreleased", f"# C\n\n## Unreleased\n\nI.\n- new\n\n{old}", (), "1.4.0", "### Updated"),
        ("intro only, entries from git log", f"# C\n\n## Unreleased\n\nI.\n\n{old}", ("v1.3.0",), "1.4.0", "### Fixed"),
    ):
        data, commits, final = release(REAL, text, "1.3.0", tags)
        check(f"{name}: version", final == expected)
        check(f"{name}: exactly one commit (got {len(commits)})", len(commits) == 1)
        check(f"{name}: the commit holds intro and link",
              bool(commits) and f"## 1.4.0\n\n{opening('I.', 'v1-4-0')}\n\n{first}\n" in commits[0])
        check(f"{name}: LF endings", b"\r" not in data)

    # Heading written by hand AND package.json already bumped: only step_push commits.
    data, commits, _ = release(REAL, f"# C\n\n## 1.4.0\n\nI.\n\n- new\n\n{old}", "1.4.0")
    check("matching hand-written heading: one commit", len(commits) == 1 and b"\r" not in data)

    # Unreleased bullets merged into an entry that already has its intro and link.
    merged = f"# C\n\n## Unreleased\n- new\n\n## 1.4.0\n\n{opening('I.', 'v1-4-0')}\n\n- hand\n\n{old}"
    data, _, _ = release(REAL, merged, "1.3.0")
    check("merged bullets stay below the link",
          f"## 1.4.0\n\n{opening('I.', 'v1-4-0')}\n\n### Updated\n\n- new\n- hand\n".encode() in data)

    # The Unreleased intro moves into an existing entry that has none.
    merged = f"# C\n\n## Unreleased\n\nI.\n\n- new\n\n## 1.4.0\n\n{link('v1-4-0')}\n\n- hand\n\n{old}"
    data, _, _ = release(REAL, merged, "1.3.0")
    check("intro merged onto the existing link's line",
          f"## 1.4.0\n\n{opening('I.', 'v1-4-0')}\n\n### Updated\n\n- new\n- hand\n".encode() in data)

    text = f"# C\n\n## 1.4.0\n\nI.\n\n- new\n\n{old}"
    data, commits, _ = release(DRY, text, "1.4.0")
    check("a dry run writes and commits nothing", data == text.encode() and not commits)

    with sandbox(f"## 1.4.0\n\n{opening('I.', 'v1-4-0')}\n\n- a\n", "1.4.0"):
        notes = publish.extract_notes("1.4.0")
    check("release notes keep the intro and its link", notes == f"{opening('I.', 'v1-4-0')}\n\n- a")

    with sandbox(f"## 1.4.0\n\n{link('v1-4-0')}\n\n## 1.3.0\n- old\n", "1.4.0"):
        notes = publish.extract_notes("1.4.0")
    check("an entry with only the link still gets a release title", notes == f"Release 1.4.0\n\n{link('v1-4-0')}")


def section_rules() -> None:
    """The "---" above each "## " heading separates sections; it is not an entry's content.

    The rule closing the Unreleased section was folded into the release as a bullet, so every
    case compares the whole file: a moved, doubled or missing rule shows up."""
    top = "# C\n\n---\n\n"
    old = f"## 1.3.0\n\n{opening('Old.', 'v1-3-0')}\n\n- old\n"
    new = f"## 1.4.0\n\n{opening('I.', 'v1-4-0')}\n\n"
    unreleased = "## Unreleased\n\nI.\n\n- new\n\n---\n\n"
    # For merges into an entry that already has the intro.
    bare = "## Unreleased\n\n- new\n\n---\n\n"
    for name, text, tags, want, expected in (
        ("rules: folded Unreleased", f"{top}{unreleased}{old}", (),
         f"{top}{new}### Updated\n\n- new\n\n---\n\n{old}", "1.4.0"),
        ("rules: merged into an entry", f"{top}{bare}{new}- hand\n\n---\n\n{old}", (),
         f"{top}{new}### Updated\n\n- new\n- hand\n\n---\n\n{old}", "1.4.0"),
        ("rules: merged into a link-only entry", f"{top}{bare}{new}---\n\n{old}", (),
         f"{top}{new}### Updated\n\n- new\n\n---\n\n{old}", "1.4.0"),
        # A section holding only the rule has nothing to release: no bump, no new entry.
        ("rules: empty Unreleased", f"{top}## Unreleased\n\n---\n\n{old}", (), f"{top}{old}", "1.3.0"),
        ("rules: entries from git log", f"{top}## Unreleased\n\nI.\n\n---\n\n{old}", ("v1.3.0",),
         f"{top}{new}### Fixed\n\n- Fixed: fix: something\n\n---\n\n{old}", "1.4.0"),
    ):
        data, _, final = release(REAL, text, "1.3.0", tags)
        check(f"{name}: version (got {final})", final == expected)
        check(f"{name}: file (got {data.decode('utf-8')!r})", data.decode("utf-8") == want)


def groups() -> None:
    """Release sections are grouped under "### Added", "### Fixed", "### Updated", "### Internal"."""
    top = "# C\n\n---\n\n"
    old = f"## 1.3.0\n\n{opening('Old.', 'v1-3-0')}\n\n### Fixed\n\n- old\n"
    new = f"## 1.4.0\n\n{opening('I.', 'v1-4-0')}\n\n"
    end = f"\n---\n\n{old}"

    def unreleased(body: str, intro: str = "I.\n\n") -> str:
        """An Unreleased section; intro="" for merges into an entry that has its own."""
        return f"{top}## Unreleased\n\n{intro}{body}\n---\n\n"

    for name, text, want in (
        # Loose bullets are sorted by label, in group order, keeping their order within a group.
        ("groups: loose bullets sorted",
         unreleased("- Changed: c\n- Fixed: f\n- Added: a\n- Removed: r\n- plain\n") + old,
         f"{top}{new}### Added\n\n- Added: a\n\n### Fixed\n\n- Fixed: f\n\n"
         f"### Updated\n\n- Changed: c\n- Removed: r\n- plain\n{end}"),
        # Same-named groups merge: one heading each, Unreleased entries first.
        ("groups: merged group by group",
         unreleased("### Added\n\n- a2\n\n### Fixed\n\n- f2\n", "") + new
         + f"### Added\n\n- a1\n\n### Updated\n\n- u1\n{end}",
         f"{top}{new}### Added\n\n- a2\n- a1\n\n### Fixed\n\n- f2\n\n### Updated\n\n- u1\n{end}"),
        # Changed / Removed fold into Updated; a themed heading leaves the label to decide.
        ("groups: other headings folded",
         unreleased("### Removed\n\n- r\n\n### Search\n\n- Fixed: f\n- s\n\n### Added\n") + old,
         f"{top}{new}### Fixed\n\n- Fixed: f\n\n### Updated\n\n- r\n- s\n{end}"),
        # Intro prose stays above the groups; nested and continuation lines stay with their bullet.
        ("groups: intro and multi-line entries",
         unreleased("- Changed: c\n  - nested\n\n  more\n- Added: a\nwrapped\n") + old,
         f"{top}{new}### Added\n\n- Added: a\nwrapped\n\n"
         f"### Updated\n\n- Changed: c\n  - nested\n\n  more\n{end}"),
        # "Internal:" sorts last, and wins even under another group's heading.
        ("groups: internal label",
         unreleased("- Internal: i\n- Added: a\n\n### Fixed\n\n- Internal: j\n- f\n") + old,
         f"{top}{new}### Added\n\n- Added: a\n\n### Fixed\n\n- f\n\n"
         f"### Internal\n\n- Internal: i\n- Internal: j\n{end}"),
        # The heading, not the label, keeps an already sorted entry in Internal when merging.
        ("groups: internal merged",
         unreleased("### Internal\n\n- Fixed: i2\n", "") + new + f"### Internal\n\n- i1\n{end}",
         f"{top}{new}### Internal\n\n- Fixed: i2\n- i1\n{end}"),
        # No older entry: the file must not end in a blank line.
        ("groups: only section in the file",
         f"{top}## Unreleased\n\nI.\n\n- Added: a\n", f"{top}{new}### Added\n\n- Added: a\n"),
    ):
        data, _, _ = release(REAL, text, "1.3.0")
        check(f"{name}: file (got {data.decode('utf-8')!r})", data.decode("utf-8") == want)

    # Headings with nothing under them are not something to release.
    data, _, final = release(REAL, unreleased("### Added\n", "") + old, "1.3.0")
    check("groups: empty headings are not released", final == "1.3.0" and data.decode("utf-8") == top + old)

    # Commit subjects are grouped by type, including a scope and a breaking-change mark.
    with sandbox(f"{top}## Unreleased\n\nI.\n\n---\n\n{old}", "1.3.0", ("v1.3.0",)) as (path, _):
        fake = publish.run

        def run_log(cmd, env=None):
            """The sandbox's fake, with one commit subject of each kind in the log."""
            if cmd[:2] == ["git", "log"]:
                return subprocess.CompletedProcess(cmd, 0, "docs: d\nfix(a)!: f\nfeat(b): n\ntest: t\nchore(deps): c\nci: i\nbuild: b\n"
                                                   "refactor(x): r\nchore: release 1.3.0\n", "")
            return fake(cmd, env)

        publish.run = run_log
        publish.step_version(REAL)
        text = path.read_text(encoding="utf-8")
    want = (f"{top}{new}### Added\n\n- Added: feat(b): n\n\n### Fixed\n\n- Fixed: fix(a)!: f\n\n"
            f"### Updated\n\n- Changed: docs: d\n\n"
            f"### Internal\n\n- Internal: test: t\n- Internal: chore(deps): c\n- Internal: ci: i\n"
            f"- Internal: build: b\n- Internal: refactor(x): r\n{end}")
    check(f"groups: git log subjects (got {text!r})", text == want)

    # GitHub release notes keep the group headings and stop at the next release.
    with sandbox(want, "1.4.0"):
        notes = publish.extract_notes("1.4.0")
    check("groups: release notes keep the headings", "### Added" in notes and "### Updated" in notes and "- old" not in notes)


def history_split() -> None:
    """Older releases live in CHANGELOG_HISTORY.md, behind a pointer section in CHANGELOG.md."""
    pointer = "## Older releases\n\n[CHANGELOG_HISTORY.md](CHANGELOG_HISTORY.md).\n"
    entry = f"## 1.3.0\n\n{opening('Intro.', 'v1-3-0')}\n\n### Added\n\n- old\n\n---\n\n"
    # Merging into the release right above the pointer must not pull the pointer into it.
    data, _, _ = release(REAL, f"# C\n\n---\n\n## Unreleased\n\n- Added: new\n\n---\n\n{entry}{pointer}", "1.2.0")
    want = (f"# C\n\n---\n\n## 1.3.0\n\n{opening('Intro.', 'v1-3-0')}\n\n### Added\n\n- Added: new\n- old\n\n"
            f"---\n\n{pointer}")
    check(f"history: pointer survives a merge (got {data.decode('utf-8')!r})", data.decode("utf-8") == want)

    with sandbox("# C\n", "1.4.0") as (path, _):
        for name in ("package.json", "README.md", "CHANGELOG_HISTORY.md"):
            (path.parent / name).write_text("https://example.com/x\n" if name == "CHANGELOG_HISTORY.md" else "{}\n",
                                            encoding="utf-8")
        found = publish.url_errors()
    check(f"history: its URLs are checked (got {found})", len(found) == 1 and "CHANGELOG_HISTORY.md" in found[0])

    ignored = (publish.ROOT / ".vscodeignore").read_text(encoding="utf-8").splitlines()
    check("history: left out of the package", "CHANGELOG_HISTORY.md" in ignored
          and "extension/changelog_history.md" in publish.FORBIDDEN_IN_VSIX)


def refusals() -> None:
    """A release without its intro stops before anything is committed or written."""
    old = f"## 1.3.0\n\n{opening('Old.', 'v1-3-0')}\n\n- old\n"
    entry = f"## 1.4.0\n\n{opening('I.', 'v1-4-0')}\n\n- hand\n\n"
    for name, text, version, tags, code in (
        ("Unreleased without intro", f"## Unreleased\n\n- new\n\n{old}", "1.3.0", (), "INTRO_MISSING"),
        ("Unreleased groups without intro", f"## Unreleased\n\n### Added\n\n- new\n\n{old}", "1.3.0", (), "INTRO_MISSING"),
        ("second paragraph", f"## Unreleased\n\nI.\n\nMore.\n\n- new\n\n{old}", "1.3.0", (), "INTRO_MISSING"),
        ("two intros", f"## Unreleased\n\nJ.\n\n- new\n\n{entry}{old}", "1.3.0", (), "INTRO_MISSING"),
        ("heading ahead without intro", f"## 1.4.0\n\n- new\n\n{old}", "1.3.0", (), "INTRO_MISSING"),
        ("matching heading without intro", f"## 1.4.0\n\n{link('v1-4-0')}\n\n- new\n\n{old}", "1.4.0", (), "INTRO_MISSING"),
        ("tagged version without Unreleased", old, "1.3.0", ("v1.3.0",), "TAG_EXISTS"),
    ):
        with sandbox(text, version, tags) as (path, commits):
            try:
                publish.step_intro(REAL)
                got = ""
            except publish.StepFailed as err:
                got = err.code
            untouched = path.read_bytes() == text.encode() and not commits
            # A dry run only warns.
            publish.step_intro(DRY)
        check(f"refusal: {name} (got {got!r})", got == code and untouched)

    # main() must refuse before the step that commits a dirty tree.
    reached = []
    saved = (publish.step_prereqs, publish.step_tokens, publish.step_dirty, sys.argv, sys.stdin)
    with sandbox(f"## Unreleased\n\n- new\n\n{old}", "1.3.0"):
        publish.step_prereqs = lambda args: None
        publish.step_tokens = lambda args: {}
        publish.step_dirty = lambda args: reached.append("dirty") or sys.exit(99)
        # No terminal: a failure exits at once instead of prompting.
        sys.argv, sys.stdin = ["publish.py"], io.StringIO()
        try:
            publish.main()
            status = 0
        except SystemExit as stop:
            status = stop.code
        finally:
            publish.step_prereqs, publish.step_tokens, publish.step_dirty, sys.argv, sys.stdin = saved
    check(f"refusal: main stops first (exit {status})", status == publish.EXIT["INTRO_MISSING"] and not reached)


def ci_modes() -> None:
    """The Open VSX release path: argument validation, the tag check, and the token handling."""
    def exit_of(argv: list) -> object:
        """main() with these arguments and no terminal; returns its exit status."""
        saved = (sys.argv, sys.stdin)
        sys.argv, sys.stdin = ["publish.py", *argv], io.StringIO()
        try:
            with contextlib.redirect_stderr(io.StringIO()):
                publish.main()
            return 0
        except SystemExit as stop:
            return stop.code
        finally:
            sys.argv, sys.stdin = saved

    with sandbox("# C\n", "1.3.0"):
        # Tag push publishes to Open VSX, so skipping that store while tagging must be refused.
        check("ci: --skip-openvsx without --skip-tag is refused",
              exit_of(["--skip-openvsx"]) == publish.EXIT["PREREQUISITE"])
        # Without --ci-build the source directory would be ignored and a real publish would start.
        check("ci: --ci-source alone is refused", exit_of(["--ci-source", "x"]) == 2)
        check("ci: the two CI modes are exclusive", exit_of(["--ci-build", "v1.3.0", "--ci-openvsx", "x.vsix"]) == 2)
        # An empty tag must fail the version check, not fall through to the real release flow.
        check("ci: an empty tag fails the version check",
              exit_of(["--ci-build", ""]) == publish.EXIT["VERSION_MISMATCH"])
        check("ci: a tag that is not the package.json version fails",
              exit_of(["--ci-build", "v9.9.9"]) == publish.EXIT["VERSION_MISMATCH"])

        # A matching tag reaches packaging, with the CI log length.
        packaged = []
        saved_package = publish.step_package
        publish.step_package = lambda version, lines=12: packaged.append((version, lines))
        try:
            check("ci: a matching tag packages", exit_of(["--ci-build", "v1.3.0"]) == 0 and packaged == [("1.3.0", publish.CI_LOG_LINES)])
        finally:
            publish.step_package = saved_package

        # A source directory with no package.json is refused before anything is built.
        with tempfile.TemporaryDirectory() as empty:
            check("ci: a source without package.json fails",
                  exit_of(["--ci-build", "v1.3.0", "--ci-source", empty]) == publish.EXIT["PREREQUISITE"])

        # Open VSX publish: a missing file fails; a stored token is removed so OIDC is used.
        check("ci: a missing .vsix fails", exit_of(["--ci-openvsx", "nope.vsix"]) == publish.EXIT["PACKAGE_FAILED"])
        seen = []
        saved_run = publish.run
        publish.run = lambda cmd, env=None: seen.append((cmd, env)) or subprocess.CompletedProcess(cmd, 0, "", "")
        os.environ["OVSX_PAT"] = "secret"
        try:
            with tempfile.TemporaryDirectory() as tmp:
                vsix = Path(tmp) / "a.vsix"
                vsix.write_bytes(b"x")
                status = exit_of(["--ci-openvsx", str(vsix)])
        finally:
            publish.run = saved_run
            os.environ.pop("OVSX_PAT", None)
        cmd, env = seen[0] if seen else ([], {})
        check("ci: publishes with trusted publishing and no stored token",
              status == 0 and "--trusted-publishing" in cmd and "--skip-duplicate" in cmd
              and publish.OVSX_PACKAGE in cmd and "OVSX_PAT" not in env)

    # Local output that vsce would pick up from the working tree stays out of the package.
    ignored = (publish.ROOT / ".vscodeignore").read_text(encoding="utf-8").splitlines()
    check("package: .saropa and reports are excluded and checked",
          {".saropa/**", "reports/**"} <= set(ignored)
          and {"extension/.saropa/", "extension/reports/"} <= set(publish.FORBIDDEN_IN_VSIX))


pure_functions()
refusals()
ci_modes()
history_split()
release_steps()
section_rules()
groups()
if errors:
    print(f"check_publish_links FAILED ({len(errors)})")
    for e in errors:
        print(f"  - {e}")
    sys.exit(1)
print("check_publish_links OK")
