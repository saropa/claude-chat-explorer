# BUG (localization): claude-chat-explorer: l10n calls exist but no translation can load

Filed by saropa_translate, the translation hub (ruling D35). The full report, its evidence and
its status live there; this file only points at it.

- Hub ID: `infra_claude_chat_explorer_translation_not_wired`
- Full report: https://github.com/saropa/saropa_translate/blob/main/bugs/infra_claude_chat_explorer_translation_not_wired.md
  (on the PC: `D:\src\saropa_translate\bugs\infra_claude_chat_explorer_translation_not_wired.md`)
- File: `package.json` (paths relative to `d:\src\claude-chat-explorer`)
- Locales: all
- Severity: Medium

## Summary

- E1 (Medium): 99 `l10n.t(` calls, but no `l10n` field in `package.json` and no bundle files tracked.
- E2 (Low): no `package.nls*.json`; manifest strings are literal (audit: 67 lines; a re-count with a wider key list found 72).
- E3 (Low): `vscode:prepublish` has no l10n extraction or parity check.

Audit identifiers covered (`reports/config_audit_2026-11-29.md`): E1, E2, E3.

Status is kept only in the full report. When this is fixed here, add the fixing commit to the
full report so the hub can close it.
