# BUG: claude-chat-explorer: l10n calls exist but no translation can load

**Status: Fixed** (wiring only; no locales translated)

The full report lives in the translation hub.

- Hub ID: `infra_claude_chat_explorer_translation_not_wired.md`
- Full report: `d:\src\saropa_translate\bugs\qa_queue\infra_claude_chat_explorer_translation_not_wired.md`
- Severity: Medium
- Found: 2026-11-29, translation configuration audit (E1, E2, E3)

## Finish Report (2026-11-30)

Scope of the fix: wiring only. No locales are translated. Hard-coded English strings remain unwrapped (`bugs/ux_hardcoded_english_strings.md`): 50 notification calls with a literal first argument in 13 files, and 159 lines in 24 files with a literal `title`, `aria-label`, `data-tip` or `placeholder` value; other webview and host text is not counted.

Review findings, fixed in `scripts/l10n_extract.js`:

- A `/` after `}`, or at the start of a second or later template substitution, was read as division, so a quote or backtick inside such a regex was read as code.
- A `/` after postfix `++`, `--`, `!` or a property named like a keyword was read as the start of a regex.
- A quoted string left open at end of file was accepted; unbalanced braces were not detected; a line continuation shifted reported line numbers.
- A destructured or aliased `l10n`, and `import { l10n }`, hid calls without an error.
- A literal in a ternary passed to `tr()`, or a table not listed in `FORWARDERS`, was accepted.
- `.tsx`, `.mts` and `.cts` files were skipped.

Hardening: a line-based cross-check that every visible `l10n.t(` is seen by the tokenizer; `displayName`, `altText` and `capabilities` text added to the manifest scan; `.gitignore` and `.vscodeignore` cover `l10n/*.tmp` and the hub's `.saropa-translate-tmp-*` files; `.vscodeignore` also covers `.saropa-translate/**`. The `scripts/publish.py` VSIX requirement matches the lower-cased archive names.

Tests: new `scripts/checks/check_l10n_extract.js` (tokenizer cases, rejected forms, English output of the digest, drift and idle tables through a stand-in translator), added to `vscode:prepublish`.

Known limit: a regex written directly after `)` is read as division. A resulting unterminated string, unbalanced brace or unseen call fails the extraction; that is not proof for every input.

Unverified: behavior in a running VS Code window.
