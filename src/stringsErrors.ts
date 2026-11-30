/**
 * English source strings of the pure and worker-side modules (batch 5 of plans/history/2026.11/2026.11.30/ux_hardcoded_english_strings.md). Rules
 * for strings*.ts modules are in stringsCommands.ts.
 */

/**
 * Error and reason messages. The module throws or returns the English text (so comparisons keep working); the place
 * that shows it translates it with knownMessage (host) or msgKnown (page). Page global L_ERR.
 */
export const ERROR_STRINGS = {
  // client.ts: the search worker's own failures, shown by the panel, the results editor and commands that ask the worker.
  searchTimedOut: 'Search timed out: simplify the pattern',
  workerRestarted: 'Search worker restarted',
  editorInterrupted: 'Open in editor interrupted: the search worker restarted. Try again.',
  workerStopped: 'Search worker stopped',
  workerKeepsStopping: 'The search worker keeps stopping. Reload the window to try again.',
  workerNotRunning: 'Search worker is not running',
  // expandRun.ts and extension.ts: why a card could not load its details or related sessions.
  badPattern: 'The search pattern is not valid',
  notIndexed: 'This session is not indexed yet',
  detailsFailed: 'Could not load details',
  relatedFailed: 'Could not load related sessions',
  // gitLive.ts and extension.ts: the reason on a card's Git part. {0} is git's own text and stays as git wrote it.
  folderMissing: 'The working folder no longer exists',
  folderNotGit: 'The working folder is not a git folder',
  folderNotScanned: 'The working folder was not scanned',
  noFolder: 'No working folder is recorded for this session',
  gitStateFailed: 'Could not read git state',
  gitStateFailedWhy: 'Could not read git state: {0}',
  gitMissing: 'Git was not found on this computer',
  gitUnavailable: 'Git is unavailable: {0}',
  gitTimedOut: 'Git info timed out',
  // stateDb.ts: why the archived session import found nothing. {0} is a key name, a path, seconds or the tool's own text.
  dbKeyMissing: 'The key {0} was not found in the database, so the agent has stored nothing there yet.',
  dbNotJson: 'The value stored under {0} is not JSON.',
  dbNoList: 'The value stored under {0} has no hiddenSessionIds list.',
  dbMissing: 'The database file {0} does not exist.',
  sqliteMissing: 'The sqlite3 command-line tool was not found on your PATH. Install it and try again.',
  sqliteSlow: 'The sqlite3 tool did not finish within {0} seconds.',
  sqliteFailed: 'The sqlite3 tool failed: {0}',
  // keepWarmSettings.ts: why Claude's settings.json was left alone.
  notAnObject: 'top level is not an object',
  settingsBusy: 'settings.json kept changing while it was being updated; try again',
  // worker.ts and digestStore.ts: internal faults that reach an error message through a failed request.
  indexNotReady: 'index not ready',
  badDigestState: 'invalid digest state',
  badSessionId: 'invalid session id',
  // webApi.ts: Web sessions failures, and the stand-in title of a session that has none.
  signIn: 'Sign in with the Claude Code CLI (claude auth login) and retry',
  webHttp: 'Web sessions request failed (HTTP {0})',
  webListShape: 'Web sessions response had an unexpected shape',
  webTranscriptShape: 'Web transcript response had an unexpected shape',
  webUntitled: 'Untitled web session',
} as const;

/**
 * Interface text of editorDoc.ts (not its generated documents, which stay English). Never matched as an error. Empty:
 * everything editorDoc.ts writes is part of the generated results document.
 */
export const EDITOR_STRINGS = {} as const;
