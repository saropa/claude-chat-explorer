/**
 * English source strings of commands, notifications and status bar items that are built outside vscode-importing files
 * (batch 1 of plans/history/2026.11/2026.11.30/ux_hardcoded_english_strings.md). Files that import vscode call vscode.l10n.t with a literal instead.
 * A strings*.ts module holds only "export const NAME_STRINGS = {...} as const" tables with literal values: the
 * extractor reads every one of them, so no registry needs an entry.
 */

export const COMMAND_STRINGS = {
  // Usage Summary group labels, built in usageSummary.ts.
  weekOf: 'Week of {0}',
  unknownGroup: '(unknown)',
  // Context-full toasts, built in contextWarn.ts; {0} is the session title.
  warn90: 'Session "{0}" is 90% full. Start a new session or run /compact soon.',
  warn80: 'Session "{0}" is 80% full. The session may auto-compact soon.',
  // Command titles quoted inside messages when the manifest cannot be read; same text as package.nls.json.
  buildTitle: 'Saropa: Build Session Digests',
  timelineTitle: 'Saropa: Show Decisions Timeline',
} as const;
