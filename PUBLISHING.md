# Publishing Saropa Chats

Plain steps. Website screens change; where a screen may differ, check the site.

## 1. Check what already exists
Other Saropa extensions (saropa-log-capture, saropa_lints) use the publisher `saropa`.
The publisher, the Open VSX namespace and probably both tokens already exist.
A normal release needs only `VSCE_PAT`: GitHub Actions publishes to Open VSX without a token (section 6).
`OVSX_PAT` is only for the `--openvsx-local` fallback.
- The scripts read tokens from the environment variables `VSCE_PAT` and `OVSX_PAT`.
- Check they are set (a number above 1 means set; never print the values):
  - `printenv VSCE_PAT | wc -c`
  - `printenv OVSX_PAT | wc -c`
- Look in the `.env` files of your other Saropa repos. Do not paste secrets anywhere.
- Verify each token works:
  - `npx @vscode/vsce verify-pat saropa -p "$VSCE_PAT"`
  - `npx ovsx verify-pat saropa -p "$OVSX_PAT"`
- The needed tokens pass and are set in your shell: go to step 5.
- They pass only from a `.env` file: do step 4 to put them in your shell.

## 2. If the VS Code Marketplace token is missing
(check the site if the screen differs)
1. Sign in to Azure DevOps with the Microsoft account that owns the `saropa` publisher.
2. Open User settings, then Personal access tokens, then New token.
3. Organization: "All accessible organizations" (required).
4. Scopes: Custom defined, show all scopes, Marketplace, tick "Manage".
5. Set an expiry (maximum 1 year). Write the date in a calendar.
6. Copy the token once. It cannot be shown again.
- Publisher: the Visual Studio Marketplace publisher management page lists publishers.
  The id `saropa` must already exist. The id can never be changed. If it is missing, create it there.

## 3. If the Open VSX token is missing (fallback only)
(check the site if the screen differs)
1. Sign in to Open VSX with GitHub.
2. Accept the Eclipse Foundation publisher agreement. An Eclipse account linked to the GitHub account is required.
3. Open User settings, then Access Tokens, then Generate New Token. Copy it once.
4. Create the namespace once: `npx ovsx create-namespace saropa -p "$OVSX_PAT"`. It fails harmlessly if it already exists.
5. The verified-owner badge needs a separate ownership claim request on the Open VSX side.

## 4. Store the tokens
- Add to `~/.zshrc`:
  - `export VSCE_PAT="..."`
  - `export OVSX_PAT="..."`
- Run `source ~/.zshrc`.
- Never commit them. Never paste them in chat. Replace them before they expire.

## 5. Dry run
- `cd` into the repo, then `python3 scripts/publish.py --dry-run`
- It publishes, tags and releases nothing. It runs the checks, compiles, packages the `.vsix` and prints what a real run would do.
- Needs: on `main`, clean working tree, in sync with origin. Add `--allow-dirty` (dry run only) to tolerate a dirty or unsynced tree.

## 6. Real publish
- `python3 scripts/publish.py` (no flags). It publishes without asking for confirmation.
- A dirty working tree is committed (`git add -A`, every changed and untracked file) and pushed. Local commits ahead of origin are pushed. Check `git status` first.
- Needs: on `main`, not behind origin, `gh` logged in, package.json version equal to the top CHANGELOG entry (the script bumps it for a `## Unreleased` section or a newer top heading).
- If `VSCE_PAT` is not set, the Marketplace is skipped; the script prints where to upload the `.vsix` by hand.
- Needs a release intro: one very short sentence saying what is in the release, written as a plain paragraph under `## Unreleased`, above the `###` groups. Without it `publish.py` stops before changing anything.
- After a version is tagged, the next release needs a new `## Unreleased` section. If it holds only the intro, the entries come from the commit subjects since the tag.
- It publishes to the Marketplace, then tags and creates the release. The tag push publishes to Open VSX (below).
- `--skip-openvsx` needs `--skip-tag`.

### Open VSX (GitHub Actions)
- `.github/workflows/release.yml` runs when a version tag (`v1.2.3`) is pushed. It checks the tag against
  `package.json`, packages the `.vsix` from the tagged commit and publishes it with Open VSX trusted publishing
  (no stored token). The Marketplace gets the locally built `.vsix`; CI builds its own from the same commit.
- Check the result on the repository's Actions page. A successful local run does not mean Open VSX has the version.
- Retry: on the Actions page open "Release", choose "Run workflow" and enter the tag (for example `v1.6.0`).
  An already published version is skipped.
- The `.vsix` is always built from the tag's files. The release script (`publish.py`) comes from the branch the
  workflow is run on, so tags made before the workflow, such as `v1.5.1`, can be run too.
- Test the setup without releasing anything: `gh workflow run release.yml --repo saropa/claude-chat-explorer -f tag=v1.5.1`.
  The log should show a "Trusted publishing token issued" line, then that the version is already published.
- Trusted publisher on open-vsx.org (Settings, Trusted Publishers): namespace `saropa`, extension
  `claude-chat-explorer`, repository `saropa/claude-chat-explorer`, workflow `release.yml`, no environment.
  Renaming the workflow file breaks it. Any branch or tag that runs the file is trusted.
- Fallback when the workflow cannot run: set `OVSX_PAT` and add `--openvsx-local`. For a version that is
  already tagged, upload the `.vsix` from the GitHub release at open-vsx.org instead.

## 7. After publishing
- Confirm the listing: search "Saropa Chats" in the Extensions panel.
  The Marketplace can take several minutes to validate a new version.
- Roll back: unpublish the version on the site, or publish a higher patch version.
  A version number can never be reused.
- First-publish checklist:
  - README renders without broken images.
  - The icon appears.
  - Categories are right.
  - The repository link works.
  - The extension id is `saropa.claude-chat-explorer`.

## 8. Troubleshooting
- 401 or 403: the token expired, has the wrong scope, or the wrong Organization. Make a new one (step 2 or 3).
- "publisher not found": the publisher id is wrong. It must be `saropa`.
- "version already exists": bump the version in package.json and add a CHANGELOG entry.
- A failing check in `publish.py` prints the reason on one line.
