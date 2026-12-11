# Changelog

Release notes for Saropa Chats, newest first. Dates are the git dates of each release.

Full release history: <https://saropa.com/developers/saropa-chats/changelog/>

<!--
Maintenance: every release heading is followed by one blank line. Every released version is laid
out as: heading, blank, a very short intro sentence saying what is in the release with the link to
its saropa.com anchor on the same line, blank (some Markdown renderers need it before a list),
then the groups. The intro line reads:
  Intro sentence. [saropa.com](https://saropa.com/developers/saropa-chats/changelog/#vX-Y-Z)
Write the intro under Unreleased, as a plain paragraph above the groups, before releasing:
scripts/publish.py refuses to release without it. The Unreleased section gets no link.
vX-Y-Z is the version with dots replaced by hyphens (1.3.0 becomes v1-3-0). scripts/publish.py
appends the link to the intro line when it releases a version. 0.x releases link to the
archive page (https://saropa.com/developers/saropa-chats/changelog/0.x/#vX-Y-Z). Links to the bare page stay valid after a new major:
the page forwards them to that major's archive.

Entries in every release (Unreleased included) are grouped under these headings, in this order,
with a blank line around each; an empty group is left out:
  ### Added    new features, settings, commands and files
  ### Fixed    bug fixes
  ### Updated  changes and removals
  ### Internal no effect on what an extension user sees or does: publish and build scripts, tests
               and checks, CI, refactors, developer docs, repository housekeeping
scripts/publish.py keeps the grouping when it releases: loose bullets are sorted by their
"Added:", "Fixed:" or "Internal:" label (anything else goes to Updated).

Releases 0.32.0 and older are in CHANGELOG_HISTORY.md, linked from the "Older releases" section
at the end of this file.
-->

---

## Unreleased

The dead task button and the Background Tasks tab now default to the current project, use the warning color, show each task's identifiers, and stop opening blank sessions.

### Added

- Added: "Kill task" for a shell task in the Background Tasks tab. It appears only when the session process is verified and exactly one process tree below it carries the task's command text and started at or just before the task's launch; a modal confirmation names the task, process, PID and full command line, then `taskkill /PID <n> /T /F` ends the tree, the end is re-checked and the list rescans. The target is matched again right before the kill. The Claude process itself and anything outside its descendants is never a target. With zero or several matches the row says why and keeps "Copy stop instruction"; agents, monitors and scheduled jobs say they cannot be killed from outside.
- Added: the Details fold shows the evidence for a verdict: "Task launched <time>; session process started <time>", whether the PID's start time was verified, a PID now held by a different process, a shell's found OS PID, and an output file that is missing on disk.
- Added: "Dismiss all orphaned" and any other multi-task dismiss ask first in a modal dialog with the count, like the bulk archive. The two share one confirmation helper (`confirmModal`).
- Added: each task in the Background Tasks tab has a "Details" fold with its task id, session id, session PID (running, or no longer running), subagent ids, output or agent log file and transcript path, plus a "Copy details" button. A shell's own operating system PID is stated as unknown because no log records it.
- Added: an "All projects" switch in the tab, and the tab says which scope it shows. It opens on the current project.

### Fixed

- Fixed: a task whose session was resumed or whose session file outlived a restart showed "Session PID: <n> (running)" and was not called dead. The PID is now checked against the start time the session file recorded (a different start means the PID was reused), and a task launched before its session process started is dead, because a task cannot outlive its process. Badges now read "Dead" (with evidence, tooltip gives the reason) or "Probably dead" (no session file, or stale).
- Fixed: the sidebar button and the session row counts counted dead tasks of every project (for example 58 with rows from other projects). They now count the current project only, and the button reads "N dead or probably dead tasks in <project>"; the tab heading shows the same number for the same scope.
- Fixed: "Open session" in the tab opened blank sessions with no explanation. A session whose transcript file is missing (only its subagent logs remain) or empty is no longer opened; a message states the reason and the transcript path. A session of another project asks first, because it can open blank in this window.
- Fixed: the dead task button, and the row counts, no longer show while a search or any filter is active, and return when it is cleared.
- Fixed: dead tasks were drawn in error red. The button, the row counts, the "Probably dead" badge and the tab heading now use the theme's warning colors.

## 1.7.0

A new Background Tasks tab lists shells, agents, monitors and scheduled jobs that no session log records as ended, and the session list points out the ones that are dead or probably dead. [saropa.com](https://saropa.com/developers/saropa-chats/changelog/#v1-7-0)

### Added

- Added: "Saropa Chats: Background Tasks" (also in the "..." menu of the view). It lists background tasks from every session, including those started inside subagents, with their age, last activity and recent token use, marks the ones that are using tokens now or whose session process is gone, keeps old ones visible as stale, and opens the session from the row. It cannot stop a task itself.
- Added: a red "N dead or probably dead tasks" button above the session list, and a red count on each session row that owns such a task. Either one opens the matching tasks.
- Added: "Dismiss" and "Dismiss all orphaned" in the Background Tasks tab hide tasks from the list and the counts without deleting anything; dismissed tasks can be shown and restored.
- Added: "Copy stop instruction" for a task whose session process is running copies a sentence asking Claude to stop it and opens that session.

### Internal

- Added: Oxlint with type-aware rules (`.oxlintrc.json`, `npm run lint`, and a "lint extension" task that lists findings in the Problems panel).
- Changed: cleared all lint warnings. Three rules that flagged intentional code are off (`no-control-regex`, `unicorn/no-useless-spread`, `unicorn/no-new-array`), the rest are fixed in code with no change in behavior, and the "lint extension" task no longer runs on folder open because the Oxc extension already reports the same findings.

---

## 1.6.0

Open VSX releases are now published by GitHub Actions without a stored access token. [saropa.com](https://saropa.com/developers/saropa-chats/changelog/#v1-6-0)

### Updated

- The project name beside each chat (shown when searching all projects) is now a folder icon instead of truncated text such as `tr...`; hover it for the full folder name.

### Internal

- Fixed: `scripts/checks/check_scan.js` expands Windows 8.3 short temp paths (`RUNNER~1`) before comparing them with git's output, which made the chat work check crash on the GitHub runner and blocked the CI package step.
- Fixed: `.vscodeignore` now excludes the untracked local `.saropa/` and `reports/` folders, which a local build had packaged into the released VSIX; `scripts/publish.py` fails the package step if either appears.
- Added: `.github/workflows/release.yml` publishes a pushed version tag to Open VSX with trusted publishing (OIDC), and can be run by hand for an existing tag, including tags made before the workflow.
- Changed: `scripts/publish.py` leaves Open VSX to that workflow; `--openvsx-local` publishes with `OVSX_PAT` as a fallback, and `--skip-openvsx` now needs `--skip-tag`.

---

## 1.5.1

Session rows keep their color bar for as long as the Activity view colors the session. [saropa.com](https://saropa.com/developers/saropa-chats/changelog/#v1-5-1)

### Fixed

- A session with an Activity color now always shows its color bar in Session Manager, including archived rows and search results. Before, the bar was hidden once the session had been idle for 3 minutes, while the Activity view still showed the color.

### Updated

- Removed: the `saropaChats.colorDormantMinutes` setting, which only controlled that hiding.

---

## 1.5.0

File search results are less busy, with one icon on the title line showing what each session did with the file. [saropa.com](https://saropa.com/developers/saropa-chats/changelog/#v1-5-0)

### Fixed

- Windows only: a `file:` or `edited:` search written with forward slashes now matches the stored backslash paths, so a session that read or edited the file is recognized as such. macOS and Linux paths already matched.
- A session that only mentions a path in text or commands is no longer reported as having read it, and its details no longer list the search text as a file that was read.

### Updated

- In `file:` and `edited:` results, the read or edited pill and the path line are replaced by an icon on the title line: pencil (edited or written), eye (read or searched) or speech bubble (only mentioned in text or commands). Its tooltip lists the matching paths.

## 1.4.2

Each session row now shows context fill once, as a ring measured against the model's context window. [saropa.com](https://saropa.com/developers/saropa-chats/changelog/#v1-4-2)

### Updated

- Changed: the context ring fills against the model's context window, the same figure as the percent, so the ring, its hover text and the details popover agree. Warning color from 80 percent and error color from 90 percent, also on running, waiting, unread and background sessions. Hover shows the percent and the token counts.
- Removed: the percent pill on session rows (shown from 60 percent). The percent is in the ring's hover text and the details popover.
- Removed: the `saropaChats.contextRingTokens` setting.

---

## 1.4.1

A build check that could fail at random now gives the same result on a busy machine. [saropa.com](https://saropa.com/developers/saropa-chats/changelog/#v1-4-1)

### Internal

- The pull request check (`check_prs`) holds its fake clock until real file system calls finish, so a busy disk no longer fails the sidebar lookup timing assertion during a build.

---

## 1.4.0

Interface text is now translatable, and Activity and context warnings cover only the current project. [saropa.com](https://saropa.com/developers/saropa-chats/changelog/#v1-4-0)

### Added

- Added: a rating prompt. After the 2nd successful resume (the same session twice counts), one notification asks for a rating or review, with the buttons Rate on Marketplace and Rate on Open VSX, each opening that review page. It is shown once ever. The code is in `src/ratePrompt.ts`.
- Added: the interface text is translatable: notifications, quick picks, progress and status bar text, the sidebar, the project status page, Activity (including its browser view, whose page language now follows the display language), Options, Claude Config, and error and reason messages. English is the source text in the `src/strings*.ts` tables; no translations are included yet. Generated documents (including the Decisions timeline), clipboard text, the output log, Show Diagnostics and the key names in the project status shortcut list stay English.
- Added: the changelog links to its saropa.com pages (the full release history in the header and a link at the end of each released version's intro), and the extension homepage is now https://saropa.com/developers/. `scripts/publish.py` adds the link to each new release. `scripts/checks/check_changelog_links.js` runs before packaging and fails on a missing or wrong link.

### Fixed

- Fixed: automatic session titles never ran, because the context warnings used up the list of live sessions first. They now run when turned on, and only for sessions of the current project (the open workspace folders).
- Fixed: the Activity panel and its browser view showed activity of other projects' sessions, drawn in colors with no row in the session list and able to push this project's sessions out of the 8 followed. They now follow, draw, count and name only sessions of the current project (the open workspace folders, the same rule as the session list). All chats means all live sessions of this project. With no folder open, nothing is followed.
- Fixed: the Activity diagram's busy ring, waiting outline and ripple used the link color (or another session's) instead of the owning session's color, and a held center could fade in another session's color.
- Fixed: since 1.0.0, Activity showed no background-task pills (running shell commands and agents): drawing the first pill threw an error. Covered by `scripts/checks/check_activity_page.js`.
- Fixed: a search that failed or timed out showed the ordinary session list with no failure message (a timeout left an empty list). The panel now shows "Search failed" or "Search timed out: simplify the pattern" in the same style as "No matches", captions the sessions under it "Sessions below are not search results", and announces it to screen readers, again after a retry with Enter.

### Updated

- Changed: context-full notifications, the activity bar badge, the "sessions near full" status bar item and the extension API's live `state` now cover only the current project's sessions (the open workspace folders); with no folder open they show nothing. Clicking the status bar item now also clears the search, the All projects option and the date filter, and the item no longer counts archived sessions, so the list matches its count. Account & Usage totals still cover all projects.
- Changed: a search with no matches now shows one line, "No matches", closed by a rule, without repeating the search term. The session list that stays under it is captioned "Sessions below are not search results". Screen readers are told "No matches" once when a search enters that state, not on repaints or while further typing still finds nothing. In high-contrast themes the rule uses the theme's contrast border color. Covered by `scripts/checks/check_webview.js`.
- Changed: the Activity diagram in the sidebar now scales with its section. It fills the sidebar width (the 300px cap is gone) and, after the section is resized with the splitter, the height left above the pills and caption, and it follows later resizes. Circles, icons and labels scale evenly without stretching. At natural height the diagram is at most half the window height. The browser view is unchanged.
- Changed: the Decisions timeline document is English in every display language, from its heading to its Dialog and Message tags. Its project pick, tab title and messages stay translatable.
- Changed: some English wording differs: counts use whole singular and plural sentences (Claude Config now reads "1 entry"), and the digest card's size-limit warning names the shortened part "left open" instead of "open".
- Changed: brackets inside a subagent's description are left out of the card's note that names the subagent.
- Changed: the minimum supported VS Code version is now 1.146.0 (was 1.90.0), matching the @types/vscode 1.146.0 development dependency; @types/node is updated to 26.6.11.

### Internal

- Added: translation wiring. `package.json` declares `l10n`, its display strings are `%key%` entries in `package.nls.json`, and `l10n/bundle.l10n.json` holds the English source of the `vscode.l10n.t` strings, generated by `npm run l10n:extract` (`scripts/l10n_extract.js`). `scripts/checks/check_l10n.js` runs before packaging and fails on a stale bundle, a literal or missing manifest key, an unused key, a missing or out-of-date build output, or a locale file that is not valid JSON, has empty text or changes placeholders; a locale file with missing or extra keys only warns, and English is shown for a missing key. `scripts/checks/check_l10n_extract.js` covers the extractor, which also fails on source forms that would hide a string (an aliased or destructured `l10n`, an unbalanced brace, a call its tokenizer did not see, a translator given anything but an entry of a listed table, a changed forwarder line). `scripts/checks/check_l10n_hostile.js` also runs before packaging: it builds the pages with a hostile pseudo-translation and fails on a script error or unescaped translated text. A known message inside another one (the reason in "Could not read git state: {0}") is translated too, and a subagent description cannot select the wrong message pattern. Translation temp files (`l10n/*.tmp`, `.saropa-translate-tmp-*`) are ignored by git and left out of the package. The Options screen resolves a leftover `%key%` setting text from `package.nls.json`. No translations are included yet.
- Fixed: check_ring no longer requires postRing() to sit directly before postMeta() in restore(); it checks that restore() calls it.
- Fixed: the packaging check (`scripts/checks/check_webview.js`) now allows the product-name wording of the Session Manager "Keep Claude sessions warm" menu item (label and tooltip: "Claude sessions", "Claude settings"), so `npm run package` no longer fails the neutral-wording check.
- Changed: release commits made by `scripts/publish.py` no longer carry a `Co-Authored-By` trailer.
- Changed: release notes for 0.32.0 and older moved from `CHANGELOG.md` to `CHANGELOG_HISTORY.md`, which stays on GitHub and is left out of the package; the two files link to each other, and `scripts/checks/check_changelog_links.js` and `scripts/publish.py` cover both.
- Changed: every released version needs a very short intro sentence, with its saropa.com link on the same line. `scripts/checks/check_changelog_links.js` fails on a missing intro or a link on its own line, and `scripts/publish.py` appends the link to the intro and refuses to release without it, before committing or writing anything. An already tagged version is no longer rolled forward from git log alone: it needs a `## Unreleased` section with the intro (and the entries still come from git log when that section holds only the intro).
- Fixed: `PUBLISHING.md` gave `scripts/publish.py` with no flags as the dry run, which publishes, and named a `--publish` flag that does not exist. The dry run is `--dry-run`; the real publish takes no flags and commits and pushes a dirty tree itself.

---

## 1.3.0

Adds screen-share mode, per-session title generation and more Session Manager actions, and fixes chat colors. [saropa.com](https://saropa.com/developers/saropa-chats/changelog/#v1-3-0)

### Added

- Added: Screen-share mode for the Account & Usage section (`saropaChats.account.screenShare`, off by default), a second checkbox in the gear popover with the hint "Hides email, name and organization". When on, email, name and organization are all left out (it implies Hide account email); plan and usage stay. Covered by `scripts/checks/check_activity_page.js`.
- Added: the Session Manager three-dot menu now also holds Build session digests, Export session digests to project, Show decisions timeline, Archive empty and tiny sessions, Usage summary and Open results in editor, in groups separated by dividers (titles and digests, cleanup, views, then the Keep warm toggle). Each item posts one `smCmd` message with a key; the host runs only the command listed for that key in `SM_CMD_ITEMS` (`src/webviewSm.ts`), so the page cannot name any other command. Usage summary now shows an error message if it fails instead of only logging. Covered by `scripts/checks/check_activity.js` and `scripts/checks/check_activity_page.js`.
- Added: "Keep Claude sessions warm" toggle in the Session Manager three-dot menu. The item shows a check while `saropaChats.keepWarm.enabled` is on and flips the setting (user settings); the existing keep-warm reconcile then installs or removes the Stop hook and shows its usual message. The check follows changes made anywhere (Settings UI, settings.json). Covered by `scripts/checks/check_activity.js` and `scripts/checks/check_activity_page.js`.
- Added: setting `saropaChats.colorDormantMinutes` (default 3, 0 never hides). A session row hides its colored marker once the session has had no activity for that long (a session that is running or has background tasks never counts as dormant), to reduce visual noise; the saved color is kept and the marker returns as soon as the session is active again. The list checks every 10 seconds, so the marker disappears on its own. Covered by `scripts/checks/check_options.js` and `scripts/checks/check_webview.js`.
- Added: right-click a session row, then "Generate Title", to write a title for that one session. It uses the same generator, backup under ~/.claude/backups/session_titles and write as the bulk command, shows a progress notification and ends with a message naming the new title, or the reason nothing was written (open or recently changed session, no usable prompts, failure, cancelled). Hidden from the Command Palette. Covered by `scripts/checks/check_activity.js`.
- Added: Hide account email setting (`saropaChats.account.hideEmail`, off by default) for the Account & Usage section. A gear button at the right end of the section header opens a popover with a Hide account email checkbox; when on, the Email row of the ACCOUNT block is left out (plan, name and usage stay). Display only: the account data and the public API still include the email. The choice is stored in the extension settings (user, or workspace where already overridden), so Settings and settings.json stay in step with the checkbox.
- Added: the Activity idle caption is clickable for the chat it names. Clicking "title — waiting for you" (or idle, working ...) opens that chat when it is waiting for you or when no other chat is working (button label "Open this chat"). While other chats work and the followed chat is not waiting, the click still opens the busiest other chat. It reuses the existing `actFocusOther` message and host handler; the page sends the target kind (self or other) with it and the host opens exactly that kind, or shows "No other chat is working now" when none is left. The target rule lives in `clickKind` / `clickTargetsSelf` (`src/activityIdle.ts`) and is keyed on whether a chat is followed, not on its title, so an untitled chat is labelled and opened the same way. Covered by `scripts/checks/check_activity.js` and `scripts/checks/check_activity_page.js`.

### Fixed

- Fixed: Generate Title (row right-click) and Generate session titles now skip every session with a running Claude process, read fresh from ~/.claude/sessions at the moment of the run, so a chat open in another VS Code window or a terminal is never written to, even when it was resumed seconds ago or has been idle for more than 5 minutes; the bulk run used to skip only this window's chat and recently changed files. In a narrow sidebar the Account & Usage, Session Manager and Activity header labels now end in an ellipsis instead of running under the gear and three-dot buttons (the Account summary's room for its gear was also being reset to 0). Calling the popover helper again for the same button replaces its registry entry instead of adding a stale one. package.json is stored with LF line endings again, and a new .gitattributes (`* text=auto eol=lf`) keeps every text file LF.
- Fixed: chat colors stay consistent across several VS Code windows. Each window now merges the stored color map before writing: entries another window added are kept, and an index already stored for a chat wins over this window's index. Two windows no longer evict each other's entries or write on every refresh at the 500-entry cap. The states that count as busy (running, background) are defined once (`BUSY_DOT_STATES` in `src/liveState.ts`) and shared by the host and the session list, and a check fails if one is renamed. A pinned row or search result that is out of date now uses the newest activity time known for that chat, so its marker is not hidden while the chat is active. Covered by `scripts/checks/check_activity.js`, `scripts/checks/check_dots.js` and `scripts/checks/check_webview.js`.
- Fixed: the Activity diagram's center outline now shows only while the followed chat's dot is waiting, that is while it needs a permission or an answer from you, with one ripple when it starts. It was drawn at the end of every turn and could stay until the next message; it now clears as soon as the dot leaves waiting. A chat with no dot has no outline, and the Chat node's outline for a question to you is unchanged. A followed chat that no longer has a dot (closed, deleted) is no longer a click target: the click shows "<title> is no longer open" instead of opening it. Covered by `scripts/checks/check_activity.js` and `scripts/checks/check_activity_page.js`.
- Fixed: if the settings popover helper is missing, the Account & Usage gear is now hidden (with one console warning) instead of staying as a button that does nothing. A check now fails if the Account and Activity header gears differ in size.
- Fixed: only one header popover (Session Manager, Activity, Account & Usage) is open at a time; opening one closes the others, and Escape closes only the open one and returns focus to its button. Generate Title on a row now also skips a session that is open in a chat tab (any window), not only the current chat and files changed in the last 5 minutes; its messages are translation-ready.
- Fixed: the Activity caption no longer says "Waiting for you" when no chat is waiting. The live caption was set at the end of every normal turn (`end_turn`) and stayed up after the session dot moved to idle or unread; it was also untranslated and could not be clicked. The live caption is gone, and the end of a turn now also drops tool calls that never got a result, so a stale "Running: ..." caption cannot hide the idle caption; "waiting for you" now comes only from the idle caption, which reads the session dot, goes through `vscode.l10n.t` and names the chat. Covered by `scripts/checks/check_activity.js`.
- Fixed: a chat's saved Activity color is now permanent. Before, when a returning chat's color was also held by another live chat, it took a new color and the saved entry was overwritten, so it never got its own color back. Now the first color a chat is given is saved once and never changed; on a clash the loser shows a temporary color until the holder is gone. When the 500-entry limit is reached, the oldest chats that are not live are forgotten first; live chats are never dropped. Clashes are settled by saved-entry age, not the caller's chat order, so the pane and the browser view show the same colors; a temporary color never takes another live chat's saved color, and a new chat avoids colors owned by dormant saved chats where a free one exists. Live chats count as recently seen for the limit (written at most every 10 minutes when nothing else changed). Covered by `scripts/checks/check_activity.js`.

### Updated

- Changed: hidden Account details are now removed on the host before the panel receives them (new `redactAccount` in `src/acctRedact.ts`), so a hidden email is never in the page. Flipping either setting re-posts the loaded data without a rescan, so turning hide off brings the email back. The public API `getAccountUsage` is unchanged and still includes the email. Covered by `scripts/checks/check_account.js`.
- Changed: the title generator moved from the sparkle button in the whole view's title bar to a three-dot menu on the Session Manager header (a sibling of the collapse button, so opening it does not collapse the section). Its popover holds "Generate session titles", which runs the same command; Escape closes it and returns focus to the button. The command stays in the Command Palette. Covered by `scripts/checks/check_activity.js` and `scripts/checks/check_activity_page.js`.
- Changed: "Regenerate" is now "Generate" everywhere: the command is "Saropa Chats: Generate Session Titles", with Generate session titles in the menu and Generate and write in its mode picker. The command id `saropaChats.regenTitles` is unchanged so keybindings keep working.
- Changed: the Activity settings moved from the whole panel's "..." menu to a gear button at the right end of the Activity section header, so they read as settings of that section. Its popover holds Refresh speed and Fade speed (Slow / Medium / Fast radios, with the value in effect shown in ms, so a custom value from settings.json is visible), an "All chats" checkbox (was the "Show All Chats" menu item) and an "Open in browser" button. Escape closes it and returns focus to the gear. Choices are written through the same guarded settings write as before; the popover follows changes made in Settings or settings.json, and a write that fails or does not take effect snaps the control back and shows an error. The Slow / Medium / Fast values now live only in `src/activityFeed.ts` (`SPEED_CHOICES`). The `saropaChats.activityAllChats` command is now titled "All Chats". Covered by `scripts/checks/check_activity.js` and `scripts/checks/check_activity_page.js`.

---

## 1.2.0

The idle Activity caption names the followed chat; all chats show by default. [saropa.com](https://saropa.com/developers/saropa-chats/changelog/#v1-2-0)

### Added

- Added: when nothing is in flight, the Activity diagram's caption names the chat it follows and its state, for example "your look scroll fade — waiting for you", plus "· 2 other chats working" when other live chats are running or have background tasks. A live caption from real events still wins; the idle text returns when it clears. A chat that is waiting for you but still has background tasks reads "waiting for you · background tasks running", and such a chat counts as working for the other-chats hint. The idle text replaces a stale live caption as soon as the chat starts waiting. It updates when the chat's dot or the focused chat changes, and not while a chat switch is pending. Strings go through `vscode.l10n.t`; titles are cut by characters, not UTF-16 units, so an emoji is never split.
- Added: while the Activity idle caption shows "N other chats working", an open button (→) appears beside it (the caption text is also clickable) and opens the busiest of them: a running chat first, then one with background tasks, then the most recently active. The caption shows "Finding the busiest other chat…", then "Opening <title>…", or "No other chat is working now" / "Could not open <title>" (also when the chat could not be opened at all). A double click opens once; while the click is in progress the button stays in place, disabled, so keyboard focus is kept. The result stays on screen for 4 s even if the chat waits or a tool call ends meanwhile. Without other working chats the button is hidden, and over a live caption it is disabled. The browser view is unchanged.

### Fixed

- Fixed: when a window started on an older build and the extension host later restarted on a newer one (no window reload), toggling a new setting such as Show All Chats failed silently with VS Code's "not a registered configuration" toast. The extension now checks at startup whether the window knows every setting the installed version declares, and shows one warning with a Reload Window button when it does not. A failed write from the Activity menu or the Options screen shows the same prompt. The text lives in `src/staleConfigUi.ts`, the detection in `src/staleConfig.ts`, covered by `scripts/checks/check_staleconfig.js`.
- Fixed: a "waiting for you" event no longer clears the Activity caption while another tool call is still running.
- Fixed: a malformed live-state entry (missing dot, missing or non-array `also`, unknown state) can no longer break the Activity idle caption; it reads as idle.

### Updated

- Changed: the Activity idle caption names the followed chat even when it has no open tab, using the session title from the index (looked up once per chat, cached for 5 minutes, updated at once when the auto-titler renames the chat, and dropped once the chat is no longer live).
- Changed: "Show All Chats" (`saropaChats.activity.allChats`) is now on by default, so the diagram follows every live chat instead of only the focused one. Turn it off in the Activity ... menu or in Settings. A `false` already set in user, workspace or folder settings is kept: the new default applies only where no value is set.
- Changed: README sidebar screenshot retaken after the rename. It now shows "Saropa Chats", the separate Session Manager pane with New session and Clean up, and the Activity pane below.

### Internal

- Changed: `scripts/publish.py` retries a failed step by itself when its Retry / Abort prompt gets no answer for 20 s (any keystroke cancels the timer). After 3 automatic retries in a row the prompt waits indefinitely.

---

## 1.1.0

Adds a digest AI call limit, a session file layout warning, and fixes. [saropa.com](https://saropa.com/developers/saropa-chats/changelog/#v1-1-0)

### Added

- Added: when stored digests show that the session file layout changed, the panel's status area shows one line, for example "Session file layout changed: 2 digests could not read dialog answers, 1 digest had no end-of-turn field", with a Show Output action that opens the Saropa Chats output. The counts come from flags stored in the digests (new `noStopField` flag), so the line survives reloads. Each Build, Rebuild and automatic pass recomputes it. It is hidden when both counts are 0. Digests built before this change have no `noStopField` flag, so they count as 0 for it until rebuilt.
- Added: setting `saropaChats.digest.maxAiCallsPerRun` (default 200, 0 turns AI parts off; also on the Options screen). A Build, a Rebuild or one automatic pass stops calling the AI once it has made that many calls, retries included. The remaining sessions keep the exact parts and read "not generated", and the completion message says the cap was reached.

### Fixed

- Fixed: digests whose AI parts were not generated said they are retried on the next build, but Build skipped them. Build now includes them.
- Fixed: the Decisions Timeline's session-file links opened the file directly, so a session file over 50 MB was opened in the editor. They now go through the same opener as the Digest card's Message links, which names the line instead.
- Fixed: when a run's AI call cap was used up, a session that already had a digest lost its goal, decisions it picked and Left open to an exact-parts-only rebuild. The previous AI parts are now kept (and the digest stays marked as missing AI parts, so the next Build retries it). Sessions with no previous digest still get the exact parts.
- Fixed: with `saropaChats.digest.maxAiCallsPerRun` at 0, every digest was saved as failed and Build listed all of them again on every run. A cap of 0 now saves the AI parts as turned off, so a second Build reports everything up to date. The "turned off" note names both settings and promises no retry.
- Fixed: the Build list repaired old digests inside a request with the default 6 s timeout, and the startup drift line used the same timeout while the worker waited for the index, so both could time out on a large history. Both now use the long timeout, the repair is limited to 100 digests per listing, and the drift line is recomputed when indexing finishes.
- Fixed: Rebuild skipped the drift line refresh when the claude program was missing.

### Updated

- Changed: digest AI replies are no longer failed for small slips. An index sent as text ("3") is read as a number, duplicate and out-of-range indexes are dropped, blank Left open items are dropped and only the first 5 are kept. Each correction is written to the Saropa Chats output. Only a reply that is not JSON, has no goal, or has fields of the wrong type is retried.
- Changed: the Build confirmation states the bound with retries ("up to K AI calls, at most K×3 with retries") and names the cap when it can cut the run short. The completion message gives one count of digests whose AI parts were not generated, with the reasons.
- Changed: a digest built before decisions carried a time is no longer rebuilt (with AI) for that. The times are filled in from the session record and the digest file is rewritten when Build, the automatic pass or the timeline lists digests.

### Internal

- Changed: every Digest card, row marker and snippet string of the panel sits in one constants block (`DIGEST_TEXT` in `src/webviewDigest.ts`), and the host localizes it through `vscode.l10n.t` and sends it to the panel. The drift line wording also lives in one table (`DRIFT_STRINGS` in `src/digestMd.ts`).

---

## 1.0.0

Adds session digests, a Decisions Timeline, all-chats and browser Activity views, and optional keep-warm. [saropa.com](https://saropa.com/developers/saropa-chats/changelog/#v1-0-0)

### Added

- Added: "Saropa: Show Decisions Timeline". Pick All projects or one project with digests to open a read-only editor tab of every Dialog and Message decision, newest first and grouped by day. Each entry shows the project, the session title, the source, the exact quote (Dialog: question → answer) and a link that opens the session file at that line. With no decisions yet, a message points at "Saropa: Build Session Digests" and offers to run it.
- Added: the Digest section and the exported Markdown note "Dialog answers could not be read" when a session answered question dialogs but none of the answers could be read. The output channel gets one line per window. When no assistant row has a `stop_reason` field, "Session ended without a close" is no longer set.
- Added: clicking the context ring on a chat row (or focusing it and pressing Enter or Space) opens a small context popover: a token bar of the ring limit in the ring's colors, the context details (percent full, used of the model window, model, compactions, lag and approximate notes) and a Resume button. Escape, a second click or a click elsewhere closes it; the click does not open the row. No compact action is offered: the extension has no way to run /compact in a session.
- Added: each background-task pill shows how long its oldest task has run (for example 4m 12s), updated every second while a pill is visible.
- Added: in the browser view, clicking a legend entry or a pill reveals that chat's session in VS Code. The page reports each click as sent, done or failed. The request is POST /focus with the token, a matching Origin and Host, a JSON body and a chat id the legend shows; anything else is a 404.
- Added: "Saropa: Open Activity in Browser" (Command Palette and the pane's ... menu) shows the Activity diagram in the external browser under the project title, in the all-chats mode with each chat's colour and a legend of live chats. It is served by a local-only server (127.0.0.1, random port, secret token in the address; other hosts are refused) and updates live; nothing is read from the chat logs while no browser page is open. On a remote window the port is forwarded by VS Code. If the browser cannot be opened, the address is shown to copy.
- Added: README embeds an animated GIF of the Activity diagram (images/activity_panel.gif) showing nodes lighting up as Claude works.
- Added: the setting "Keep Claude sessions warm" (`saropaChats.keepWarm.enabled`, off by default; also on the Options screen). When on, the extension copies a small Node.js script to `~/.claude/saropa-chats/keep_warm.js` and adds it to `~/.claude/settings.json` as a Stop hook. An idle session is pinged after 50 minutes with a short "warm" reply so the 1-hour prompt cache is re-read instead of rewritten; pings stop after 20 in a row until a real message is sent. Turning the setting off removes only that hook. Needs Node.js on the PATH; an unreadable settings.json is never overwritten. Pause with `~/.claude/keepwarm.off` or `.claude/keepwarm.off` in a project. Review fixes: the setting is application-scoped (a workspace cannot flip it); several windows no longer race on settings.json (the file is rewritten only when it changes, through a unique temp file, re-checked before the rename, symlinks and file mode kept); uninstalling the extension removes the hook and the script copy; a ping reply that is not exactly "warm · ..." still counts toward the 20-ping cap (the watcher flags the ping), but only when it is at most 80 characters, so a long real reply after a wake resets the count; `CLAUDE_CONFIG_DIR` is honored for settings.json, the script copy and the state files (else `~/.claude`); the hook command is the absolute path of `node`, re-resolved and rewritten on activation when it changes (for example after an nvm switch); each hook run writes `saropa-chats/last_run.json` as a heartbeat; uninstall still deletes the script copy (which stops the pings) and prints how to remove the settings entry when the cleanup code cannot load; a status-bar item "Warm" (flame icon, with today's ping count) shows only while the setting is on, its tooltip lists pings today, the share of cached context read, and the last hook run, it turns to the warning color when the hook is installed but has not run for 24 hours (the Claude Code hook format may have changed), and clicking it opens Settings filtered to keep-warm (command "Saropa Chats: Keep Warm Settings"); popups are translatable and no longer state the minutes or ping limit. `scripts/install_local.py` always exits 2 when packaging fails (npm's code is printed), and the "Install local build" task passes the script path as an argument so paths with spaces work.
- Added: "Show All Chats" in the Activity ... menu (setting `saropaChats.activity.allChats`, off by default; applies without a reload). The diagram then shows the flashes and background-task pills of every live chat (up to 8 at once, the focused chat first), not only the focused one. The focused chat still keeps its caption and waiting state.
- Added: in that mode each chat gets its own colour from a fixed 20-colour palette (src/chatColors.ts), kept the same across reloads and never shared between live chats while 20 or fewer are live. It shows as a bar on the left edge of the chat's row in the session list and as the glow of its flashes and pills on the diagram.
- Added: the palette follows the programmer-standard categorical hues (Trubetskoy's 20 colours, Kelly's maximum-contrast set, Tableau), ordered so neighbours differ strongly, with every colour at least 3.5:1 against a dark (#1e1e1e) and 4.0:1 against a white sidebar. Pale members of those sets cannot meet 3:1 on both backgrounds, so each hue was shifted to a shared luminance band.
- Added: session digests. "Saropa: Build Session Digests" builds a short record of each session (goal, your decisions, files changed, references, work left open), after a count confirmation, with a cancelable progress notification. Decisions are quoted exactly: answers from the question dialog (with the question) and the messages the AI marks as decisions, each linking to its line in the session file.
- Added: rows with a digest show a small page marker (hover for the goal, click to open the Digest section), and the expanded card has a Digest section with a Rebuild button.
- Added: search covers digest text. A session found only by its digest shows the digest line labeled "Digest". New `digest:<text>` token searches digest text only.
- Added: "Saropa: Rebuild Session Digest" in the row context menu, and "Saropa: Export Session Digests to Project", which writes `docs/history/chats/YYYY-MM-DD_<title>_<id>.md` per session plus `INDEX.md`.
- Added: settings `saropaChats.digest.auto` (off: rebuild out-of-date digests in the background once a session has been quiet for 10 minutes) and `saropaChats.digest.useAi` (on: Haiku writes the goal and the work left open).

### Fixed

- Fixed: a digest whose decisions had no recorded time (a dialog answer row without a timestamp, or a message at time 0) was listed as out of date after every build, so the automatic rebuild re-ran the AI on it every pass. Each decision now gets a time when the digest is built: its own, else the nearest earlier message time, else the session last activity.
- Fixed: digests and the Decisions Timeline: a chat with no agent reply is no longer logged as stop_reason layout drift; a damaged stored decision is skipped instead of breaking the timeline (errors now show a message); `(#333)` and `#0` are no longer read as PR numbers (leading zero rejected, `(#N)` must end the line); the timeline splits lines on a lone CR so links land on the right line; timeline text is localized; the Build confirmation says "1 session"; the AI call estimate counts the longest block header; a dropped timeline tab no longer says to run a search; digests whose decisions lack a time are rebuilt.
- Fixed: the context popover follows its ring slot on window and panel resizes (not only scroll) and closes when the row is gone; it stays inside the panel horizontally and is never wider than a narrow sidebar. Focus returns to a re-rendered slot only when the render dropped focus, so it is never pulled back later. The slot button is named with the chat status and the context percent, the popover is a dialog named by its heading and takes focus on open, open-row slots align to the first title line in engines without the lh unit, and the ring, token bar, popover border and focus ring stay visible in high-contrast themes and forced-colors mode.
- Fixed: context popover review findings. It opens above a ring slot near the bottom edge instead of being clipped; the ring tooltip no longer reappears over it; scrolling re-places it while the slot is in view and closes it only when the slot leaves the view; a live update rewrites the details in place so a focused Resume button keeps its focus; focus returns to a pinned row's slot after closing (pinned rows now update by diff); a tap on a chat with no context data shows a "No context data for this chat" message instead of nothing.
- Fixed: a background task whose finish notice never arrived kept a pill and a background dot forever. A task stops counting once both its launch and the last write to its chat log are more than 6 hours old; a log written again brings it back.
- Fixed: a change in the log format of background-task launches silently emptied the pills. A launch line with no readable task id is now written once to the output channel.
- Fixed: in open rows the ring slot now centers on the first title line using the title's line height (`1lh`) instead of a fixed 6px drop, so it stays aligned at any editor font size.
- Fixed: "Open Activity in Browser" showed "Not found" in remote windows (SSH, WSL, Codespaces) because the forwarded address was refused; that exact address is now accepted. The token check is unchanged.
- Fixed: the status dot in the ring stays visible while a row is hovered or focused (hover buttons and the chevron now sit left of the ring), stays centered in open rows, and a waiting dot bounces 1px inside the ring so it no longer touches the stroke. The expanded panel indent now matches the title.
- Fixed: the Activity diagram showed nothing while Claude waited on a background shell or agent. A glowing pill (terminal icon for shells, agent icon for agents, with a count when several) now shows under the diagram until the task finishes.
- Fixed: PowerShell tool calls lit Control instead of Terminal; they now light Terminal and show the same caption as Bash.

### Updated

- Changed: digest decisions now store when they were made (the dialog answer row or the owner message), for the timeline. Digests built before this change use the session's last activity instead.
- Changed: digest AI replies are checked strictly: a JSON object, a non-empty goal, whole-number decision indexes inside the session, and at most 5 non-empty Left open items. A malformed reply is retried. After the last try the digest keeps the exact parts, the AI parts read "not generated", and the start of the raw reply goes to the Saropa Chats output.
- Changed: a bare `#123` is listed as a PR reference only in PR context: after PR, pull, issue or fix/close/resolve (any case, optional colon, so `PR: #42` now matches), or as `(#123)` at the end of a commit subject. GitHub pull and issue URLs stay listed as URLs. `#333`, `color: #333` and `#000000` are no longer references. The separate CSS-color rules are removed.
- Changed: a missing `claude` CLI is no longer retried 3 times per session. Each Build or Rebuild run shows one error: the claude CLI was not found on PATH, and digests were saved with the exact parts only.
- Changed: the Build Session Digests confirmation shows the session count and an estimated maximum number of AI calls (pieces per session from the trimmed input size, plus merge calls). With AI parts off it says no AI calls are made.
- Changed: Export Session Digests to Project shows an error when no folder is open, and says when the folder pick is canceled. With several folders it still asks which one to use.
- Changed: a digest file with another version or no `v` field is listed as out of date and rebuilt, and is never read as a current digest.
- Changed: chat row header. The context ring moved to the far right of the row (after branch, size and time) in a fixed-width slot, so rings line up in a column across rows. The status dot now sits inside the ring instead of at the row's left, and the title starts at the row's left edge. While the dot is running, waiting, unread or background (including alternating multi-state colours) the ring segment takes the dot's colour; idle chats keep the blue, warning and error ring colours.
- Changed: "Open Results in Editor" lists the matching digest lines of a session found only by its digest.

### Internal

- Added: `scripts/install_local.py` and the VS Code task "Install local build" build the extension with `npm run package` and install the .vsix into local VS Code for testing (`--skip-package` reuses the existing file); the install is verified with `--list-extensions --show-versions`.
- Changed: new check `check_bg` (fixture-based task parsing, stale limit, drift notice, all-chats cap and idle cost) runs in `vscode:prepublish`; `check_browser` covers the focus request and the timer format; `check_activity` covers colours after a reload.
- Changed: the ring-slot geometry has one source. `--rs` (slot size) and `--rg` (gap before the slot) are set once; the hover offset `--rw`, the slot box, the ring size and the row gap all derive from them, so the hover buttons and chevron stay clear of the ring if either value changes.
- Changed: `check_ring` now runs in `vscode:prepublish` (after `check_dots`) and asserts that the slot offset is derived, not a literal.
- Fixed: the ring-slot CSS no longer folds into the dot rules, so `check_dots` (part of packaging) passes again.

---

## 0.49.0

The Activity section can be resized vertically, and its height is remembered per workspace. [saropa.com](https://saropa.com/developers/saropa-chats/changelog/0.x/#v0-49-0)

### Added

- Added: drag the splitter above Activity to resize it vertically (arrow keys work too, double-click resets); height is remembered per workspace

---

## 0.48.0

Saropa Chat Explorer becomes Saropa Chats, with New session and Clean up buttons. [saropa.com](https://saropa.com/developers/saropa-chats/changelog/0.x/#v0-48-0)

### Added

- Changed: feat: remember open/collapsed state of Account, Session Manager and Activity sections
- Changed: feat: Clean up button archives all sessions except open ones
- Changed: feat: New session button in the Session Manager and F5 launch config
- Added: one-time migration on first start copies your old `saropaChatExplorer.*` settings (user and workspace) and stored data (pins, archive list, tags, unread marks, search history) to the new keys. Old settings.json entries are left in place and are inert; delete them when convenient.
- Added: a "New session" button at the top of the Session Manager starts a new Claude Code session; it is a filled button, not a label.
- Added: a "Clean up" button beside "New session" archives every session except the ones open now (pinned sessions are kept too), after a count confirmation. Nothing is deleted; Unarchive brings a session back. Also available as the command "Saropa: Clean Up Sessions (Archive All Except Open)".

### Updated

- Changed: refactor: rename to Saropa Chats, with migration of old setting and state keys
- Changed: style: New session button uses the muted secondary button colors
- Changed: refactor: simplify Account & Usage sidebar section to match the native layout
- Changed: the open or collapsed state of "Account & Usage", "Session Manager" and "Activity" is remembered between sessions (per workspace).
- Changed: the extension is renamed from "Saropa Chat Explorer" to "Saropa Chats". Command titles, view titles and the output channel use the new name. The extension id (`saropa.claude-chat-explorer`) and repository name are unchanged, so existing installs and links keep working.
- Changed: setting keys, command ids and view ids moved from `saropaChatExplorer.*` / `claudeChatExplorer.*` to `saropaChats.*`. Custom keybindings on the old command ids must be re-bound.
- Changed: the Activity diagram is now a collapsible "Activity" section inside the "Saropa Chats" pane, under the session list, instead of a separate pane. The Refresh Speed and Fade Speed items moved to the pane's ... menu. A collapsed Activity section stops checking the chat log.
- Changed: the yellow pinned-session star is larger (14px) so it matches the size of the status circle beside it.
- Changed: "Account & Usage" is much simpler and follows the native Claude Code layout. An ACCOUNT heading (email, plan) and a USAGE heading with three rows (Last 5 hours, Today, Last 7 days, input + output). "View details" adds name, organization, Yesterday, 3-day and 5-day rows, the input, output and cache split per window, and the per-model split.

### Internal

- Changed: chore(deps): bump the dev-minor-patch group across 1 directory with 2 updates (#5)
- Fixed: packaging failed because the @types/vscode dev dependency (^1.146.0) was newer than the supported VS Code version (^1.90.0); it is pinned back to ^1.90.0.
- Changed: scripts/publish.py no longer fails when the git tag for the current version already exists; it bumps to the next free minor and writes the commit subjects since the old tag as the new CHANGELOG entry. It still stops when there are no new commits.
- Fixed: scripts/publish.py reported "npm not found on PATH" on Windows even when npm was installed; commands are now resolved through PATHEXT so npm.cmd and npx.cmd are found.
- Added: bugs/docs_readme_screenshot_old_name.md tracks the outdated README screenshot and the wanted Activity panel GIF.

---

## 0.47.0

The Activity diagram shows sub-agent tool calls, adds speed settings, and flashes more clearly. [saropa.com](https://saropa.com/developers/saropa-chats/changelog/0.x/#v0-47-0)

### Added

- Added: the Activity panel's ... menu has Refresh Speed and Fade Speed (Slow, Medium, Fast); the new setting `saropaChatExplorer.activity.fadeMs` sets how long a flash fades (4 s by default), applied live.
- Added: while a sub-agent started from the chat runs, its own tool calls flash on the Activity diagram from the Agents node to the node of each tool it uses (for example Agents to Terminal for a Bash call), and its thinking and text give the Agents node a light flash.

### Fixed

- Fixed: Activity connectors between two groups now flash for every group change within a turn, however long the tool ran (before, a gap over 10 s such as a long agent run dropped the connector).
- Fixed: Activity flashes now read clearly in dark and light themes (the top-left sheen no longer washes out the lit circle and is far more delicate, the lit fill is stronger, the fade holds longer, and the Claude label has no dark outline).

### Updated

- Changed: the README shows a screenshot of the sidebar with the Session Manager and the Activity diagram.
- Changed: the Activity node labels rest a little dimmer (the lit state and the Claude label are unchanged).
- Changed: the Session Manager search box has a little space above it, and its hint text now reads "Search".

---

## 0.46.0

Activity now shows waiting, errors, running tools and a latest-action caption. [saropa.com](https://saropa.com/developers/saropa-chats/changelog/0.x/#v0-46-0)

### Added

- Added: the Activity panel shows when Claude is waiting for you (one soft ripple from the center, then a quiet outline until the next message; the same on Chat for a question).
- Added: a one-line caption under the Activity diagram names the latest action in plain words (descriptions, file names, hosts; never full commands).
- Added: a failed tool call, an API error or a denied permission flashes in the theme error color with a dashed outline.
- Added: a node shows a faint breathing ring from a tool call until its result arrives.
- Added: moving from one group to another flashes a connector between them, curved around the ring so it never crosses the center lines.

### Updated

- Changed: Activity panel text is smaller (8 units) and the Claude label sits tight under its icon in the center circle.
- Changed: after thinking, the center stays lit until the next group flashes or 10 seconds pass, if nothing else is lit.
- Changed: node and Claude circles have a soft top-left sheen (theme colors only, flat outline in high contrast).

---

## 0.45.0

A new Activity view diagrams what the current chat is doing, group by group. [saropa.com](https://saropa.com/developers/saropa-chats/changelog/0.x/#v0-45-0)

### Added

- Added: an "Activity" view under the session list. A diagram of Claude with eight groups (Chat, Memory, Files, Terminal, Web, Agents, Connect, Control); the line of a group flashes and fades when the current chat gets a message of that kind, and the center flashes on thinking.

### Updated

- Changed: the Activity panel looks more polished. Symmetric layout with lines running edge to edge, faint node backgrounds, crisp 16 px icons, larger labels, and a smooth glow when a group flashes (its icon and label brighten with the line). Theme colors only, stronger outlines in high contrast.
- Changed: the Activity panel reacts faster. While it is visible it checks the selected chat every 250 ms (setting `saropaChatExplorer.activity.refreshMs`, 100 to 2000), reading only newly appended bytes. Collapsed or hidden, it does no work.
- Changed: the README was updated to cover all current features.

---

## 0.44.0

The Account & Usage and Session Manager headers return to their original left position. [saropa.com](https://saropa.com/developers/saropa-chats/changelog/0.x/#v0-44-0)

### Fixed

- Fixed: the "Account & Usage" and "Session Manager" headers are back at their original left position, keeping the larger arrows.

---

## 0.43.0

The Account & Usage arrow now lines up with the Session Manager arrow. [saropa.com](https://saropa.com/developers/saropa-chats/changelog/0.x/#v0-43-0)

### Fixed

- Fixed: the "Account & Usage" arrow now lines up with the "Session Manager" arrow below it.

---

## 0.42.0

Sidebar header arrows for Account & Usage and Session Manager now match the others. [saropa.com](https://saropa.com/developers/saropa-chats/changelog/0.x/#v0-42-0)

### Fixed

- Fixed: the arrows beside "Account & Usage" and "Session Manager" in the sidebar are now the same size and shape as the other section arrows.

---

## 0.41.0

The sidebar's search, filters and session list now sit in a collapsible Session Manager panel. [saropa.com](https://saropa.com/developers/saropa-chats/changelog/0.x/#v0-41-0)

### Updated

- Changed: the sidebar search, filters and session list now sit in a collapsible "Session Manager" panel. The search box has a clear (x) button, the search toggles match VS Code's Find widget look, and the filters count pill uses the same font size as the Archived count pill

---

## 0.40.0

Account & Usage is easier to read, and the Auto-title sessions toggle no longer fails. [saropa.com](https://saropa.com/developers/saropa-chats/changelog/0.x/#v0-40-0)

### Fixed

- Fixed: the "Auto-title sessions" toggle can no longer fail. If VS Code refuses to write the setting, the choice is kept in the extension and applied at once, and a plain message offers Reload Window. The output channel logs the extension version and install path at start.
- Fixed: the "Auto-title sessions" toggle in the "..." menu now says when it fails (for example when the window must be reloaded to pick up the setting, with a Reload Window button) and confirms the new state. Each session it titles is logged in the output channel.

### Updated

- Changed: the Account & Usage section is easier to read in the narrow sidebar. Tokens are plain rows (input, output, cache write, cache read, total) instead of a bracketed cache figure, for six windows (last 5 hours, today, yesterday, last 3, 5 and 7 days) shown as collapsible blocks with the total in the heading, the 7 days also show tokens per model (top 4), labels no longer wrap, long values wrap instead of being cut off, spacing is wider, a shimmer placeholder shows while loading, and every element has a tooltip.

---

## 0.39.0

A new read-only Claude Config screen lists global and project configuration with findings by category. [saropa.com](https://saropa.com/developers/saropa-chats/changelog/0.x/#v0-39-0)

### Added

- Added: a read-only Claude Config screen (command "Claude Config", "..." menu of the view). It lists your global (`~/.claude`) and project Claude Code configuration (CLAUDE.md, settings, permissions, hooks, MCP servers, rules, skills, agents, commands) with findings by category: bloat, duplication, redundancy, gaps, opportunities and risks. Shows the chat retention setting `cleanupPeriodDays` (3650 = 10 years) and flags large values. A "Copy for AI" button copies the facts, findings and an optimisation prompt as one Markdown block.

---

## 0.38.0

Adds optional automatic titles, token totals, Account & Usage and more API methods. [saropa.com](https://saropa.com/developers/saropa-chats/changelog/0.x/#v0-38-0)

### Added

- Added: automatic session titles (setting `saropaChatExplorer.autoTitle.enabled`, default off). A live session is named once after its first prompt (topic emoji plus the first sentence, up to 50 characters) and renamed once after its third prompt, by appending a title line to the session file. Only the head and tail of the file are read, nothing runs on the prompt path, and sessions you named yourself are skipped. The emoji comes from keyword rules: 26 built-in areas, extendable with `saropaChatExplorer.emojiRules` (`emojiRulesReplaceDefaults` drops the built-in ones). `autoTitle.useHaiku` (default off) asks Haiku in the background instead. Replaces the local session-title hook.
- Added: cumulative token totals per session and per branch or pull request (input, output, cache read, cache write, kept separate, no price). Shown as a Tokens figure beside the context figure in the sidebar card, in the expanded detail of an Open Work chat, and as a per-branch total on each Open Work branch row. /compact never lowers them, and sub-agent replies count. Other extensions can read them with `tokensForChat(id)` and `tokensForWork(key)`; every method is described in docs/API.md. Existing session caches rebuild once.
- Added: the public API now exposes everything read-only: `listChats()`, `getChat(id)`, `listWork()` and `getAccountUsage()` (chat context, tokens, branches, pull requests, pinned, archived, tags, state; branches and pull requests with their chats and tokens; account email, name, organization, plan and 5-hour and 7-day tokens). `apiVersion` stays 1. See docs/API.md.
- Added: an "Account & Usage" section at the top of the sidebar (closed until opened). It shows your Claude Code email, name, organization and plan from `~/.claude.json`, or "Not signed in", and the tokens used in the last 5 hours and last 7 days (input plus output, with cache tokens beside them), summed from your local transcripts. Offline and read-only: no keychain, no network. Limits are set by Anthropic, so no percent of limit is shown.

### Internal

- Changed: dev dependency @types/node bumped from 26.6.4 to 26.6.5 (#3).

---

## 0.37.0

A public API tells other Saropa extensions which sessions read or edited a file. [saropa.com](https://saropa.com/developers/saropa-chats/changelog/0.x/#v0-37-0)

### Added

- Added: a public API for other Saropa extensions. `activate` now returns `chatsForFile(path)`, the sessions that read or edited a file (id, title, edited, last used, branch), cached 30 seconds per file. The Saropa Workspace Release Board uses it to show which sessions touched a document.

---

## 0.36.0

Project Status folds one session's branches into a single row and stops repeating its state. [saropa.com](https://saropa.com/developers/saropa-chats/changelog/0.x/#v0-36-0)

### Fixed

- Fixed: on the Project Status page, one session that created many worktrees no longer repeats its "Answer the question" or "Working..." state on every one of those rows. The state shows on one row only.

### Updated

- Changed: on the Project Status page, branches and worktrees created by the same session fold into one row titled with that session, with a collapsed "N branches" list. A branch with its own pull request, uncommitted or unpushed work, or its own need stays a separate row. Section counts and the headline count the folded row once.

---

## 0.35.0

Adds opt-in Web sessions, an Options screen and session title regeneration, and redesigns Open Work. [saropa.com](https://saropa.com/developers/saropa-chats/changelog/0.x/#v0-35-0)

### Added

- Added: an Options screen ("..." menu of the view, command "Options") that edits every Saropa Chat Explorer setting. The form is built from the extension's settings list, so new settings appear automatically. Each setting has Reset to default, changes made elsewhere show live, and Web sessions still asks for its one-time consent.
- Added: opt-in, read-only Web (cloud) sessions. Setting `saropaChatExplorer.webSessions.enabled` (default off) adds a Local | Web toggle; the Web list shows title and age, and opening one fetches its transcript on demand into a read-only Markdown tab. It uses an unofficial, undocumented Anthropic API with your Claude Code login token (read-only, never stored, refreshed or logged) and asks you to confirm once before the first call. Failures show a notice in the Web tab only. If you are signed out it says to run `claude auth login`. With the setting off there is no network call and no credential read.
- Added: the Saropa Chat Explorer activity-bar icon shows a blue count badge of sessions waiting for you, and clears it when none are.
- Added: a Density option in the View menu of the Open Work page. Relaxed (default) gives rows more room; Compact restores the tight layout. The choice is saved with the view.
- Added: setting `saropaChatExplorer.search.contextLines` (1 to 4, default 1) sets how many lines of each matching snippet a search result row shows.
- Added: an "Active" quick-filter chip with a count that shows only open chats that are running, waiting, unread or waiting on background agents.
- Added: "Regenerate Session Titles" command and a sparkle button in the view toolbar. Pick This project or All projects, preview old and new titles first, then write; each transcript is backed up under ~/.claude/backups/session_titles first. Live sessions (active or edited in the last 5 minutes) are skipped.

### Fixed

- Fixed: pinned sessions are now stored per workspace instead of being shared across all VS Code projects. Existing pins are copied into each workspace the first time it is opened; after that they are independent.
- Fixed: the orange unread dot no longer stays on the chat you are looking at. It clears when you switch to that Claude tab or refocus the window, and is not set while that tab is active in a focused window.

### Updated

- Changed: a waiting dot now bounces once every few seconds instead of throbbing constantly. Reduced-motion and the animate-dots setting still turn it off.
- Changed: the Open Work page is redesigned around "do X, because Y". Needs you and Unfinished are one ranked "Your move" group, followed by In progress, Safe to remove and Everything else (which also holds chats without a branch). Each branch is two lines with a headline (Answer, Read, Fix checks on, Address review on, Merge, Commit, Push, Remove worktree, Prune), one action and a "..." popover for the details. The header reads "Next: ... · N more need you · N waiting". Chat rows open the chat on click; star and mark-read appear on hover or focus. Sort and filters share one View menu.
- Changed: search result rows no longer show the "N hits" pill. The occurrence count is now in the tooltip of the "+N more" button.
- Changed: the "+N more" button now sits at the right edge of the search result row.
- Changed: user-visible "chats" wording is now "sessions".
- Removed: the "N sessions" label above the Pinned section. It repeated the count badge on the All sessions header.
- Changed: the session list groups are now "All Sessions" (today), "Yesterday", "This Week" (the last 7 days, not counting today or yesterday) and "Older".
- Changed: the relative-time label on each session row is smaller.
- Changed: the status filter moved from the view title bar to a filter row above the session list. It is a dropdown button (funnel and chevron) with a count pill when a filter is on, and a menu of statuses with counts. The Filter by Status command still works from the Command Palette.
- Changed: the Pinned, All sessions and Archived headers share one style (normal weight, same size, no uppercase). "Archived chats" is now "Archived sessions".

---

## 0.34.0

Chats can be pinned or unpinned from row menus and Project Status. [saropa.com](https://saropa.com/developers/saropa-chats/changelog/0.x/#v0-34-0)

### Added

- Added: Pin Chat and Unpin Chat commands in the chat row context menu, and a pin button next to Archive on the Project Status page. Pinned chats list first there, as they already do in the sidebar and results. Pins are stored as before.

---

## 0.33.0

Adds archive search, open-chat highlighting and a context ring replacing size chips. [saropa.com](https://saropa.com/developers/saropa-chats/changelog/0.x/#v0-33-0)

### Added

- Added: "Work week (Mon-Sun)" in chats active during keeps the old this-week behavior (since Monday 00:00); "this week" stays the rolling last 7 days.
- Added: a third search scope checkbox, Archive (off by default, remembered like the others). Off: searching does not match archived chats (the Results editor already skipped them). On: search text and filters also include archived chats, which list in the Archived section. With no search text the Archived section stays visible either way.
- Added: tooltips on every filter dropdown and label, the search box, section headers, message pills, the Resume button and the status filter Reset link.
- Added: the chat open in this window is highlighted in the list like the official sidebar (selection background, bold title). It follows the focused Claude tab and updates when you switch tabs; with no Claude tab focused it uses the last active tab, else the only live chat of this window.

### Fixed

- Fixed: a chat with two or three states at once (for example running plus background agents) showed no dot at all in the sidebar and Project status. The colors were set with inline styles, which the webview security policy blocks; they now come from CSS classes.

### Updated

- Changed: "this week" in chats active during is now the rolling last 7 days (was since Monday 00:00), for active and archived chats alike.
- Changed: the search scope checkboxes read Subs, Archive, External (was Subagents, All projects), in that order. Their settings and behavior are unchanged.
- Changed: archived chats show a dimmer title and a greyscale emoji.
- Changed: the Archived header reads "Archived chats" in sentence case with a smaller count pill, matching the official sidebar.
- Changed: the row size chip (Tiny, Empty, Abandoned) is replaced by a small ring that fills as the chat's context tokens grow, with a warning color at 80% and an error color at 100% or more; hover shows "136.8k of 300k tokens". New setting `saropaChatExplorer.contextRingTokens` (default 300000, minimum 10000) sets the limit and applies at once. The Tiny, Huge, Empty and Nearly full statuses and filters are unchanged.
- Changed: the dot animation is a minor throb (scale 1.15); dots with several states cycle through their colors while throbbing; grey (idle) dots never animate.

---

## Older releases

0.32.0 and older: [CHANGELOG_HISTORY.md](CHANGELOG_HISTORY.md).
