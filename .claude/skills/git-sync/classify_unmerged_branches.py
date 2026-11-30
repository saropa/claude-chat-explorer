#!/usr/bin/env python3
"""Classify every remote branch not merged into origin/main.

Design notes
  * Lives beside the git-sync skill, whose step 7 runs it first and acts on the
    verdicts.
  * Parameter-free by design (no validation flags): it runs against the repo it
    lives in (root resolved from this file's path) and only prints a table.
    It is read-only: it never fetches, deletes or pushes. Run `git fetch --all
    --prune` before it so origin/* is current.
  * Verdicts, exactly one per branch, first match wins:
      OPEN_PR        any open PR exists on the head branch. Handle it in git-sync
                     step 8. Checked first because deleting a branch closes its
                     open PR, so no delete verdict may outrank it.
      MERGED_AT_TIP  latest PR (highest number) on the head branch is MERGED and
                     its headRefOid equals the branch tip. Delete the branch.
      SUBSUMED       `git merge-tree --write-tree --merge-base=<base> origin/main
                     <branch>` yields origin/main's own tree, so merging adds
                     nothing. Delete the branch. Covers a merged PR whose branch
                     moved afterwards but whose content is in main anyway.
      PR_LOOKUP_FAILED  gh is missing or failed, so open PRs are unknown. Never
                     delete on this verdict; fix gh and rerun.
      UNIQUE_WORK    anything else (includes a merged PR with a tip mismatch that
                     is not subsumed: commits were added after the merge). Merge
                     it via a worktree.
  * The decision (decide_verdict) is pure; git and gh calls are isolated in the
    functions below it.
"""
from __future__ import annotations

import json
import subprocess
from pathlib import Path

# Repo root from this file's location (.claude/skills/git-sync/<file>: parents[3]
# is the folder holding .claude) so it works from any cwd.
REPO = Path(__file__).resolve().parents[3]

PR_LOOKUP_FAILED = "PR_LOOKUP_FAILED"
MERGED_AT_TIP = "MERGED_AT_TIP"
SUBSUMED = "SUBSUMED"
OPEN_PR = "OPEN_PR"
UNIQUE_WORK = "UNIQUE_WORK"


def decide_verdict(tip: str, prs: list[dict] | None, subsumed: bool) -> str:
    """Pure decision: map tip, PRs on the head branch and the subsumed flag to a verdict."""
    # prs None = gh lookup failed. Unknown PR state must never lead to a delete verdict.
    if prs is None:
        return PR_LOOKUP_FAILED
    # Deleting a branch closes its open PR, so an open PR outranks both delete verdicts
    # (the original order reported SUBSUMED for an open PR whose content was on main).
    if any(p["state"] == "OPEN" for p in prs):
        return OPEN_PR
    # Only the newest PR says whether the branch was landed; older closed PRs are noise.
    latest = max(prs, key=lambda p: p["number"]) if prs else None
    # A merged PR only counts when it merged exactly this tip; otherwise later commits exist.
    if latest and latest["state"] == "MERGED" and latest["headRefOid"] == tip:
        return MERGED_AT_TIP
    # Content already in main makes the branch redundant even if its PR tip differs.
    if subsumed:
        return SUBSUMED
    # No evidence the work landed: it must be merged.
    return UNIQUE_WORK


def git(*args: str) -> tuple[str, int]:
    """Run git in the repo; return (stripped stdout, return code)."""
    try:
        r = subprocess.run(["git", "-C", str(REPO), *args], capture_output=True,
                           text=True, encoding="utf-8", errors="replace")
    except OSError as e:
        # git not installed or not runnable: report as a failed command, not a traceback.
        print(f"WARNING: git failed to start: {e}")
        return "", 127
    return r.stdout.strip(), r.returncode


def list_branches() -> list[str]:
    """Remote branches not merged into origin/main, without the HEAD alias line."""
    out, _ = git("branch", "-r", "--no-merged", "origin/main")
    # "origin/HEAD -> origin/main" is an alias, not a branch.
    return [b.strip() for b in out.splitlines() if b.strip() and "->" not in b]


def is_subsumed(branch: str, main_tree: str) -> bool:
    """True when merging the branch into origin/main would change nothing."""
    base, rc = git("merge-base", "origin/main", branch)
    if rc != 0:
        # No common history: cannot prove subsumption.
        return False
    tree, rc = git("merge-tree", "--write-tree", f"--merge-base={base}", "origin/main", branch)
    # rc 1 means conflicts: the first line is then not a clean tree, so not subsumed.
    lines = tree.splitlines()
    # Empty output on rc 0 would otherwise raise IndexError; treat as not proven.
    return rc == 0 and bool(lines) and lines[0] == main_tree


def list_prs(head: str) -> list[dict] | None:
    """All PRs (any state) whose head branch is `head`; None when gh fails."""
    try:
        # UTF-8 explicitly: the Windows default code page garbles gh's JSON output.
        # --limit raised so a branch with many PRs is not truncated at gh's default 30.
        r = subprocess.run(["gh", "pr", "list", "--state", "all", "--head", head,
                            "--limit", "200", "--json", "number,state,headRefOid"],
                           capture_output=True, text=True, encoding="utf-8",
                           errors="replace", cwd=str(REPO))
    except OSError as e:
        # gh not installed: PR state is unknown, never "no PR".
        print(f"WARNING: gh failed to start for {head}: {e}")
        return None
    # A gh failure must not read silently as "no PR": surface it and signal unknown.
    if r.returncode != 0:
        print(f"WARNING: gh pr list failed for {head}: {r.stderr.strip()}")
        return None
    try:
        return json.loads(r.stdout) if r.stdout.strip() else []
    except json.JSONDecodeError as e:
        print(f"WARNING: gh pr list gave invalid JSON for {head}: {e}")
        return None


def main() -> int:
    """Print one line per unmerged remote branch."""
    main_tree, rc = git("rev-parse", "origin/main^{tree}")
    if rc != 0:
        # Without origin/main nothing can be classified; fail loudly.
        print("ERROR: origin/main not found; run git fetch --all --prune")
        return 2
    for branch in list_branches():
        # The PR head name has no remote prefix.
        head = branch.replace("origin/", "", 1)
        tip, _ = git("rev-parse", branch)
        ahead, _ = git("rev-list", "--count", f"origin/main..{branch}")
        behind, _ = git("rev-list", "--count", f"{branch}..origin/main")
        # git cherry "+" lines are commits whose patch is not in main.
        cherry, _ = git("cherry", "origin/main", branch)
        unique = sum(1 for ln in cherry.splitlines() if ln.startswith("+"))
        subsumed = is_subsumed(branch, main_tree)
        prs = list_prs(head)
        verdict = decide_verdict(tip, prs, subsumed)
        # Distinguish "no PR" from "lookup failed" in the printed row.
        pr_text = "; ".join(f"#{p['number']} {p['state']} tip_match={p['headRefOid'] == tip}"
                            for p in (prs or [])) or ("PR lookup failed" if prs is None else "no PR")
        print(f"{verdict:<14} {branch} | ahead={ahead} behind={behind} "
              f"unique_patches={unique} subsumed={subsumed} | {pr_text}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
