# PROPOSAL: Show lint warnings and type errors live in the Problems panel

**Status: Done** (with Oxlint and oxlint-tsgolint instead of ESLint, which does not support TypeScript 7; no watch script was added)

Filed: 2026-12-11, at the owner's request, from saropa_translate.

## Problem

The VS Code Problems panel stays empty while editing the Claude Chat Explorer extension code. The owner wants lint warnings and type errors to show there live, as they do in Flutter projects.

## Facts in this repo (checked 2026-12-11)

- No ESLint: no config file, and no `eslint` in package.json.
- No watcher: package.json has no `watch` script.
- `typescript` is declared (`^7.0.2`) but `node_modules\typescript` does not exist, so `npm run compile` has no local compiler.

**Blocker:** this package uses TypeScript 7 (`^7.0.2` in package.json). typescript-eslint 8.75.0 (the version used in saropa_translate) declares the peer range `typescript >=4.8.4 <6.1.0`, so the install in step 1 is expected to fail with a peer dependency conflict (not tried here). The owner decides: wait for a typescript-eslint release that supports TypeScript 7, or move this package to a supported TypeScript version. Do not force it with `--legacy-peer-deps` without that decision.

## Steps

1. Restore the declared dependencies (`npm install` in the repo root).
2. In `D:\src\claude-chat-explorer`: `npm install --save-dev eslint@^10 @eslint/js@^10 typescript-eslint@^8`.
3. Add `D:\src\claude-chat-explorer\eslint.config.mjs` from the reference below.
4. Add `"lint": "eslint src"` to the package.json scripts.
5. Add `eslint.config.mjs` to `D:\src\claude-chat-explorer\.vscodeignore` so it is not packaged in the .vsix.
6. Add a `"watch": "tsc -watch -p ."` script and, if wanted, a task for it with the `$tsc-watch` problem matcher.
7. The extension is at the repo root, so `eslint.workingDirectories` is not needed.
8. Run `npm run lint` once, then reload the VS Code window and check the Problems panel.

Installing packages needs the owner's approval first. Do not mass-fix the findings or disable rules to get a clean run; report the counts per rule.

Already done on this PC, for all projects: the VS Code user setting `typescript.tsserver.experimental.enableProjectDiagnostics` is `true`, so type errors show for every file of a TypeScript project, not only open files. The ESLint extension (`dbaeumer.vscode-eslint`) is installed.

## Reference config

From `d:\src\saropa_translate\extension\eslint.config.mjs`. Adjust `ignores` and the test folder glob to this repo.

```js
// ESLint flat config for the extension's TypeScript. It exists so that problems show live in the
// VS Code Problems panel (through the ESLint extension) and with `npm run lint`.
// The compiler (tsconfig.json) already reports type errors; these rules cover what it accepts.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  // Only TypeScript sources are linted: out/ is compiler output, tool/ is a temporary copy made
  // while packaging, and the few plain JS files have no type information for these rules.
  { ignores: ['out/**', 'tool/**', 'node_modules/**', '**/*.{js,cjs,mjs}'] },
  js.configs.recommended,
  // The non-type-checked preset: the type-checked preset adds the no-unsafe-* family, which
  // floods on parsed JSON and webview messages. The type-aware rules wanted are listed below.
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts'],
    languageOptions: {
      parserOptions: {
        // Type-aware rules need the type checker; projectService uses the nearest tsconfig.json,
        // the same one the editor uses.
        projectService: true,
        // Resolve it from this folder, so linting also works when the repo root is the open folder.
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // A promise nobody awaits loses its error, and the user's click then does nothing visible.
      '@typescript-eslint/no-floating-promises': 'warn',
      // An async function where a plain callback or a boolean is expected: rejections go
      // unhandled, and `if (promise)` is always true.
      '@typescript-eslint/no-misused-promises': 'warn',
      // `await` on something that is not a promise usually means the wrong function was called.
      '@typescript-eslint/await-thenable': 'warn',
      // An object turned into text shows "[object Object]" to the user.
      '@typescript-eslint/no-base-to-string': 'warn',
      // Dead names hide mistakes. A leading underscore marks one that is unused on purpose.
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
    },
  },
  // node:test's test() and describe() return promises that the runner itself awaits.
  { files: ['test/**/*.ts'], rules: { '@typescript-eslint/no-floating-promises': 'off' } },
);
```

With it go `"lint": "eslint src"` in package.json and, when the extension is not at the repo root, this in `.vscode/settings.json`:

```jsonc
"eslint.workingDirectories": [{ "directory": "extension", "changeProcessCWD": true }],
"eslint.validate": ["typescript"]
```
