# BUG: claude-chat-explorer: l10n calls exist but no translation can load

**Status: Fixed** (wiring only; no locales translated)

The full report lives in the translation hub.

- Hub ID: `infra_claude_chat_explorer_translation_not_wired.md`
- Full report: `d:\src\saropa_translate\bugs\qa_queue\infra_claude_chat_explorer_translation_not_wired.md`
- Severity: Medium
- Found: 2026-11-29, translation configuration audit (E1, E2, E3)

## Finish Report (2026-11-30)

Scope of the fix: wiring only. No locales are translated. Hard-coded English strings remain unwrapped (`plans/history/2026.11/2026.11.30/ux_hardcoded_english_strings.md`): 50 notification calls with a literal first argument in 13 files, and 159 lines in 24 files with a literal `title`, `aria-label`, `data-tip` or `placeholder` value; other webview and host text is not counted.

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

## Hardening (2026-11-30)

This section supersedes the known limit above and the locale-key rule in the wiring description.

- Regex after `)`: the tokenizer records which `)` closes an `if`, `while`, `for`, `for await` or `with` head and reads a following `/` as a regex. Remaining limit: a `/` after `}` is always read as a regex, so dividing an object literal or function expression is misread; a swallowed `l10n.t(` fails the cross-check.
- Cross-check: each textual `l10n.t(` is matched by offset against the sites and comment ranges the tokenizer read, so a comment marker inside a string hides nothing. A string that itself contains `l10n.t(` fails the extraction.
- Translator guard: the first argument of a translator call must be an entry of a listed table (`TABLE.key` or `TABLE[key]`, optionally through a ternary, `||` or `??`). Each forwarder entry pins its source line and declares its helper name. A `DriftTr` parameter under an unguarded name, or `x = tr`, fails. Constraint: a translator typed some other way, or renamed by destructuring or by passing it to a differently typed parameter, is not detected.
- Options screen: VS Code 1.148.0 replaces `%key%` strings when it scans an extension (locale file first, `package.nls.json` second), read from the installed application; the repository code does not control this. `resolveLeftoverNls` (`src/optionsForm.ts`) resolves any leftover reference from the package NLS files.
- English fallback: the test stand-in follows the argument handling and `{name}` replacement of the VS Code 1.148.0 extension host. It is a copy: a change in VS Code is not detected, and 1.146.0 was not read.
- Ignore patterns: the logic of hub rule `packaging.l10n_tmp_not_ignored` was read against `.gitignore` and `.vscodeignore`; both cover its probe `l10n/bundle.l10n.de.tmp`. The hub rule itself was not run. A package built with temporary files present left them out.
- Locale parity: missing or extra keys warn; empty text, changed placeholders and invalid JSON fail. The hub's `catalog_check` treats missing and orphan keys as failures only on request.
- Build freshness: the check fails with a message naming the file when a table module in `out/` is missing or older than its source. The comparison uses modification times and covers only the modules the extractor reads.

Tests for these are in `scripts/checks/check_l10n_extract.js`; the parity and freshness cases run `check_l10n.js` on a copy in a temporary folder.
