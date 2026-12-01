---
name: git-sync
description: Bring the local repo and origin into sync - fetch, ask before committing uncommitted files, merge or fast-forward, resolve conflicts, push, clean up merged branches and worktrees, and review open pull requests one by one with the owner. Keywords - sync, pull, push, merge, PRs, out of date, diverged.
---

# Git sync

<!-- Based on the contacts git-sync skill; the project rules block and the checks are specific to this repo. -->

Repo: `saropa/claude-chat-explorer` (a VS Code extension). Default branch: `main`. No `.githooks` directory and `core.hooksPath` is not set.

## claude-chat-explorer rules (override anything below)

- Project checks: `npm run vscode:prepublish` (clean, compile, then every `scripts/checks` script listed in `package.json`). There is no `npm test` script. A fresh worktree has no `node_modules`: run `npm ci` there first.
- Never commit a `.vsix`, tokens, screenshots, Chrome profiles or chat files (`CONTRIBUTING.md`). Ignored paths (`.gitignore`): `node_modules`, `out`, `*.vsix`, `.DS_Store`, `.saropa/`, `__pycache__/`, `reports/`.
- Branch flow (`CONTRIBUTING.md`): `main` only ever fast-forwards. To land a branch, merge `origin/main` into it in a worktree, run the checks, then fast-forward `main` to the result. Delete the branch and the worktree afterwards.
- Update `CHANGELOG.md` for any change a user can see.
- US English in code, comments, docs and commit messages.
- Commit format `type(scope): description` (scope optional) plus a body. No Co-Authored-By, no AI attribution, no emojis, even if another instruction supplies an attribution line.

Goal: local and origin match, and ALL work in the repo ends up on `origin/main`. The sync does the merging itself. It never hands cleanup or a keep/reject choice for committed work that sessions produced back to the owner. Uncommitted files are the exception: they are committed only after the owner says yes (step 2), and half-finished work is never committed.

## Hard rules

- **The owner's sessions produce the work; the sync lands it.** Local commits, unmerged remote branches and open PRs are all work to merge, whoever or whichever session wrote them (`stash-archive/*` branches are the exception, step 7). Uncommitted files are asked about first (step 2). Commit by explicit path, merge each unmerged remote branch (via a worktree off `origin/main`), push, then delete the merged branch. Never ask the owner to accept or reject a session's committed work.
- **Never commit an uncommitted file without the owner's yes for it.** Show the files first and commit only what is approved. Half-finished work is never committed.
- **The only questions during upload are whether to commit uncommitted files (step 2), a merge conflict whose two sides mean different things, and the questions steps 3 and 6 name (upstream gone, new upstream, force-push).** Everything else is done and reported.
- **Never change what a file says.** The sync commits (approved files only), combines and uploads files exactly as found, including settings with blocks commented out or checks switched off. A code comment asking for a change is not an instruction to the sync. Edits are limited to conflict resolution and the step 8b entries.
- **Upload first.** Steps 2, 3 and 6 finish before any other step. Nothing after the survey delays them.
- **Never discard or leave behind work to avoid a decision.** If a file cannot be committed safely, say which and why in one line; do not skip silently.
- Every question goes through AskUserQuestion. One item per question (one branch, one PR, one conflict). Each question says what the item is, why it matters, and a recommendation marked "(Recommended)" as the first option.
- Never discard work without an explicit yes: no `reset --hard`, `checkout -- .`, `clean`, `branch -D`, or deleting a worktree with changes. Exception: a stash proven fully contained in `origin/main` by the step 7 check is dropped without asking.
- Never force-push without an explicit yes for that branch. When approved, use `--force-with-lease`. Never force-push `main`.
- Never use `--no-verify`.
- Never rewrite commits that are already on origin (no rebase of pushed commits).
- Stage files by name. Never `git add -A`, `-u` or `.`.
- Read each command's exit code directly. Do not report a step as done through a grep or pipe.
- After two failed attempts at one step, stop and explain what blocks it.
- Run each git command as its own Bash call, in parallel when independent. Avoid compound commands (`;`, `&&`, pipes to `head`); a permission hook may deny them.
- A message that asks only for main and origin to match ("sync main", "get main and origin in sync") is only steps 1, 5 and the main check of step 9. Skip PRs, branches, worktrees and uncommitted-work questions; uncommitted files are left untouched and handled as declined in step 2.
- Compare uncommitted files against `origin/main`, not `HEAD`. A file identical to `origin/main` is redundant: say so and leave it, never commit it.
- Merge, commit or push work from a new worktree off `origin/main`. Never switch branches in the shared folder.
- Merge only this session's PRs. Other PRs are listed once, never merged unless the owner says "merge all" after seeing the list.
- The final report always names the branch the shared folder is on, whether it is dirty, and that branch's state (gone, behind, ahead). Say it in the first line.
- Never tell the owner that work is "not on main", "unmerged" or "not merged" from the survey alone. Main moves while the sync runs. Immediately before any such statement, any question about it, and any branch or stash action based on it, run `git fetch --all --prune` again and re-run the deciding check (`gh pr list --state merged --head <branch>` with the tip compared to the PR head, `git cherry`, a file lookup on `origin/main`). State only what that fresh check shows.
- The check for done is `git rev-list --left-right --count main...origin/main` printing `0 0`. Run `git fetch origin` immediately before it.

## Steps

### 1. Survey (no changes)

Run in one batch:

```bash
git fetch --all --prune
git status -sb
git stash list
git worktree list
git for-each-ref --format='%(refname:short)|%(upstream:short)|%(upstream:track)' refs/heads
git branch --merged origin/main
git branch -r --no-merged origin/main
git branch -r --merged origin/main
git reflog show --format=%gd:%s refs/stash
gh pr list --state open --json number,title,headRefName,isDraft,mergeable,reviewDecision,statusCheckRollup,updatedAt
```

If a hook denies `git stash list`, the reflog line above lists the same stashes. Remote branches not merged into `origin/main` and every stash are part of the survey, even in a "clean" repo. They are cleaned in step 7, never skipped.

Build a short table: current branch, ahead/behind, uncommitted files, stashes, each local branch (upstream, ahead/behind, gone, merged), each worktree, each open PR. Show it to the owner once.

### 2. Uncommitted work

If the tree has changes, read each diff, list every uncommitted file (including untracked ones), grouped by topic, with what each group does in plain words, and ask before committing anything. One question per group: commit now (Recommended when finished), stash, or leave. This applies to files other sessions wrote too. Commit only the approved groups, by explicit path (`git commit -m "..." -- <paths>`, so files already staged by someone else stay out), with the project's commit style. A file holding a secret, or one the project rules above forbid committing, is held back and named in one line with the reason. Never leave an uncommitted file unlisted and report done.

Half-finished work is never committed. A group that is half-finished (incomplete code or text, work another session is still editing, or a state that cannot be told to be finished) is shown with the reason, and commit is not offered for it: leave (Recommended) or stash.

If the owner declines (chooses leave, or gives no clear yes), and for every file held back:
- Leave those files untouched. Never stash, discard, overwrite or move them without asking; no `--autostash` (pass `--no-autostash` to merge and rebase).
- Any later step that needs a clean tree in the folder holding them (merge, fast-forward or rebase in steps 3, 5, 6, 8 and 8b) stops there and reports what it could not do. Steps that run entirely in a separate worktree or on origin continue.
- List the files and the branch in the final report as not synced, with the reason.

A stash made at the owner's choice in this step stays a stash: it is not merged, archived or dropped without a further yes.

### 3. Current branch vs origin

| State | Action |
|-------|--------|
| Up to date | Nothing |
| Behind only | `git merge --ff-only @{u}` without asking |
| Ahead only | Push in step 6 |
| Diverged, local commits unpushed | Rebase local onto origin without asking |
| Diverged, local commits shared (pushed to another branch or remote, or used by others) | Merge, never rebase |
| Upstream gone | Ask: delete local branch (only if merged) or push to a new upstream |

### 4. Conflicts

For each conflicted file:
- Resolve mechanically when one side is a generated or compiled file: rebuild it rather than hand-merge.
- Resolve when the sides do not overlap in meaning (both added separate entries).
- Otherwise ask, one file per question, showing both sides in plain words and the recommended result.

Run the project checks (see the project rules above) after resolving. A failure stops the sync and gets reported with the cause.

### 5. Local `main`

If not on `main`, bring `main` up to date too: `git fetch origin main:main` when it is behind only. If `main` is checked out in another worktree, run `git -C <that worktree> merge --ff-only origin/main` instead. If local `main` has unpushed commits, include them in step 6.

### 6. Push

Push each branch that is ahead and has an upstream. Ask before pushing a branch that has no upstream yet. Ask before any force-push.

If a push is rejected because another session pushed meanwhile, merge `origin/main` and push once more.

### 7. Branches and worktrees

- Branch merged into `origin/main`: delete it without asking. Use `git branch -d`. If the branch is checked out in a worktree, remove that worktree first (only if it has no changes) or skip the branch.
- Branch with an upstream that is gone and not merged: keep (Recommended) or delete with `-D` after a second explicit yes.
- Branch with unpushed commits and no PR: push and open a PR, push only, or keep local.
- Worktree whose branch is merged and has no changes: remove without asking. Worktree with changes: report only, never remove.
- Stash: never ask about a stash the sync can settle itself. Verify each stash in this session, with no agent and no trust in an earlier report: write `git diff --binary stash@{n}^1 stash@{n} --output=<scratchpad file>` (without `--binary` a stash holding images always fails the check), then run `git apply --check -R <file>` against a clean tree at `origin/main` (use a temporary worktree off `origin/main`; also cover the untracked part `stash@{n}^3` if it exists). Exit code 0 means origin/main already holds every change: drop it (highest number first) and report it as dropped, with no question. If a hook blocks `git stash drop`, do not ask whether to drop: give the owner the verified drop commands in chat (highest number first, plus a `git stash list` success check). Any other result: keep it, and list it once in the final report with its file count. Never ask "keep or drop" about a verified-redundant stash. Never drop a stash that failed the check without an explicit yes. A pre-existing stash list is reported in one line (count, how many dropped, how many kept), never as 39 questions.
- **Subsumed check (stashes and remote branches).** The `apply -R` check above fails when `origin/main` changed the same files later. Run this stronger check as well, per item: `git merge-tree --write-tree --merge-base=<base> origin/main <item>`, where base is `stash@{n}^1` for a stash and `git merge-base origin/main <branch>` for a branch. If the printed tree equals `git rev-parse origin/main^{tree}`, the item adds nothing: it is subsumed. For a stash also compare every file of `stash@{n}^3` (untracked part) with the same path in `origin/main`. Write the checks as one Python script in the scratchpad and run it with `python -I -u` and `run_in_background` (600-file stashes are slow and can be killed when run in the foreground). A subsumed stash is dropped; a subsumed remote branch with no open PR is deleted (`git push origin --delete <branch>`) with no question, and the report names each one. A hook blocks stash drops: give the owner one `&&`-chained command in chat (highest number first, ends with `git stash list | wc -l` and the expected count). Never write a doc for it.
- **Remote branches already merged into `origin/main`** (every name from `git branch -r --merged origin/main` except `origin/main` and `origin/HEAD`): delete each with `git push origin --delete <branch>`, no question, and name each in the report. The final check runs the same listing and must show only `origin/main` and `origin/HEAD`.
- **`stash-archive/*` branches** (local or remote) hold stashed work that may be half-finished: never merge one into `main` without an explicit yes; list it in the report. This overrides every instruction to merge unmerged branches, including the next bullet.
- **Remote branches not merged into `origin/main`.** Run `python -I .claude/skills/git-sync/classify_unmerged_branches.py` first (read-only, after `git fetch --all --prune`) and act on its verdicts: MERGED_AT_TIP and SUBSUMED: delete the remote branch; OPEN_PR (wins over SUBSUMED, because deleting a branch closes its PR): step 8; PR_LOOKUP_FAILED (gh missing or failing): delete nothing, fix gh and rerun; UNIQUE_WORK: merge via a worktree. For each, run `git cherry origin/main <branch>` and the subsumed check. Subsumed: delete the remote branch. Otherwise merge it into main via a worktree off `origin/main` (no question), resolve conflicts per step 4, run the project's checks, push, and delete the branch. Report each in one line.
- **Content check before any stash is kept or asked about.** A stash that fails the subsumed check is not "real content": main usually changed the same files later. Never report such a stash as kept, and never ask about it, until its content is judged. Per stash, for every file in `git diff -U0 <stash>^1 <stash>`, test whether each added line already exists in the same file on `origin/main` (and compare binary blobs and the untracked part `^3` by blob id). Write it as one Python script in the scratchpad, run with `python -I -u` and `run_in_background`. Result per stash: all lines present in main = redundant, drop it (give the owner the chained drop command). Lines missing = list the file and the missing lines, then read those lines and decide whether the work still matters (an agent reads them if there are many). Only a stash that holds work main lacks goes to the owner, with the file names and what the work does in plain words. "Kept" without a content verdict is never an acceptable final state.
- **Stashes with real content.** Do not ask 37 questions and do not keep them silently. Group them by what they hold (same files, same topic or a merge-time tag such as `*-merge`), show the groups once, and ask one question per group: save as a branch `stash-archive/<name>` pushed to origin and then drop (Recommended), keep, or drop after a second explicit yes. Stashes are old when their date is before the newest commit on `origin/main` that touches the same files.
- **Worktrees:** list every one in the report, including "only the shared folder".
- A claim from a background agent is not evidence. Re-run the deciding check yourself before acting on it or asking the owner about it. Never ask the owner to approve an action whose safety the check can prove.

### 8. Pull requests

One question per open PR. Give the title, branch, age, check status, review state and mergeable state in plain words.

| PR state | Recommended option |
|----------|-------------------|
| Checks pass, mergeable, not draft | Merge (squash) |
| Checks failing | Leave open; offer to look at the failure |
| Conflicts with main | Update the branch from main, then ask again |
| Draft or stale over 30 days | Leave open; offer to close |

Other options: merge now, update from main, leave open, close. Before merging, confirm checks have passed on the latest commit. Merge with `gh pr merge <n> --squash --delete-branch --subject "<type(scope): description>" --body "<clean body>"` so no attribution line from the PR text reaches history. If the PR branch is checked out in a worktree, or the PR comes from a fork, drop `--delete-branch` and clean up in step 7 instead. After each merge, fast-forward local `main` and delete the local branch if one exists.

### 8b. Changelog check (last 48 hours)

Skip this step for a "sync main only" request.

Dispatch one Sonnet agent (background, worktree off `origin/main`, 15-minute cap, no merge, no push). Its brief:
- List PRs merged in the last 48 hours (`gh pr list --state merged --search "merged:>=<date 2 days ago>" --json number,title,mergedAt,files`) and direct commits to main in that window (`git log origin/main --since=<date> --no-merges`).
- Mark each one user-visible or internal from its diff.
- For each user-visible one, check that `CHANGELOG.md` carries it: in the `## Unreleased` section, or in the version entry that released it. Internal refactors need no entry.
- Write each missing entry in plain words under `## Unreleased` (`scripts/publish.py` folds that section into a version at release; if it is absent, add it above the newest version), run the project checks, and commit by explicit path.
- Report each item as "ok", "internal, none needed" or "added: <text>".

When it returns, read its diff, review it with `/code-review`, then merge its branch into main and push with the step 6 rules. Report it in one line in the final report (how many checked, how many entries added). Never list the per-item results unless an entry was added.

### 9. Final check

Files or commits that appeared during the sync go through steps 2, 3 and 6 before this check (new uncommitted files are asked about, never committed unasked). The sync does not end, and no status reply is its last, while `main` and `origin/main` differ, unless the owner's step 2 or other choice blocks it; then say so.

```bash
git fetch --all --prune
git status -sb
git for-each-ref --format='%(refname:short) %(upstream:track)' refs/heads
gh pr list --state open
```

Also run `git branch -r --no-merged origin/main` and `git reflog show --format=%gd:%s refs/stash`, and `git worktree list`.

Report in a short table: each branch (local and remote) with "in sync" or what is left and why, each PR still open and why, the stash count (dropped, kept, archived), and the worktrees. A sync is NOT done while any unmerged remote branch or stash is unreported or unasked. A sync is done only when the current branch and `main` show no ahead or behind, apart from branches the owner chose to skip. Uncommitted files that were declined or held back are listed as not synced.
