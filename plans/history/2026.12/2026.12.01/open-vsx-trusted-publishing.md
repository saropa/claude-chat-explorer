# Open VSX trusted publishing

Open VSX publishing moved from a locally stored token (`OVSX_PAT`) to GitHub Actions with trusted publishing (OIDC), started by the release tag push. The workflow has never completed a run on GitHub, so the publish path is unverified end to end.

## What changed

- `.github/workflows/release.yml` (new): runs on `v[0-9]+.[0-9]+.[0-9]+` tag pushes and on `workflow_dispatch` with a `tag` input. Default permission is `contents: read`. Two jobs:
  - `build` (windows-latest): two checkouts, `tooling` (the workflow's own ref, supplies `scripts/publish.py`) and `source` (the tag, full history). Runs `npm ci`, then `publish.py --ci-build "$RELEASE_TAG" --ci-source source`, then uploads the `.vsix`. No OIDC permission.
  - `publish` (ubuntu-latest): `id-token: write`. Downloads the `.vsix` and runs `publish.py --ci-openvsx`. Nothing is built or installed from the repository in this job.
  - The tag reaches shell steps through an environment variable, never interpolated into script text. Concurrency is per tag, without cancellation.
- `scripts/publish.py`:
  - `CI_WORKFLOW`, `OVSX_PACKAGE` (`ovsx@1.4.0`, pinned), `OVSX_PUBLISH` (`--skip-duplicate`), `CI_LOG_LINES`.
  - `ci_build(tag, source)`: repoints `ROOT` at the checkout, requires `tag == v<package.json version>` (`VERSION_MISMATCH` otherwise), then runs `step_package` with the longer CI log.
  - `ci_openvsx(vsix)`: removes any inherited `OVSX_PAT` so OIDC is used, publishes with `--trusted-publishing`, prints the log on success and failure.
  - `--openvsx-local`: local publish with `OVSX_PAT`, as a fallback. Without it the local run no longer publishes to Open VSX or asks for a manual upload.
  - `--skip-openvsx` now requires `--skip-tag`, because the tag push starts the workflow that publishes to Open VSX.
  - `--ci-build`/`--ci-openvsx` are mutually exclusive; `--ci-source` requires `--ci-build`; both CI modes return before the release flow (no commit, push, tag or release).
  - `FORBIDDEN_IN_VSIX` gains `extension/.saropa/` and `extension/reports/`.
  - After a tag push the script prints the workflow URL, derived from `package.json`.
- `.vscodeignore`: excludes `.saropa/**` and `reports/**`. Version 1.5.1 was packaged from a working tree containing untracked local output, and its VSIX shipped `.saropa/` and `reports/` files. `vsce` packages the working tree, not git.
- `scripts/checks/check_scan.js`: `realpathSync.native` for the temp directories. The GitHub Windows runner's temp path is an 8.3 short name (`RUNNER~1`) while git prints the long name, which broke every path comparison.
- `PUBLISHING.md`, `CHANGELOG.md`: release flow and the new flags documented.
- `scripts/checks/check_publish_links.py`: new `ci_modes()` tests (see Verification).
- `.github/workflows/release.yml` comments: added to the Node setup, artifact download and publish steps and to the `publish` job's dependency.

## Release flow

1. Local `python scripts/publish.py`: preflight, build, package, VS Code Marketplace publish (`VSCE_PAT`), tag push, GitHub release.
2. The tag push starts `release.yml`. `build` verifies the tag against `package.json`, packages the `.vsix` and runs the content checks.
3. `publish` exchanges the workflow's OIDC token for a short-lived Open VSX token and uploads the `.vsix`.
4. A failed run is retried with `workflow_dispatch` and the existing tag. `--skip-duplicate` makes a repeat, or a run after `--openvsx-local`, succeed.

The Open VSX trusted publisher registration names the file `release.yml`; renaming the file breaks publishing.

## Verification

- `python scripts/checks/check_publish_links.py`: passes (`check_publish_links OK`), including the new `ci_modes()` cases: `--skip-openvsx` without `--skip-tag` refused; `--ci-source` alone refused; the two CI modes exclusive; empty and mismatched tags fail with `VERSION_MISMATCH`; a matching tag reaches packaging with the CI log length; a source without `package.json` fails; a missing `.vsix` fails; the Open VSX command carries `--trusted-publishing`, `--skip-duplicate`, the pinned package, and no `OVSX_PAT`; `.vscodeignore` and `FORBIDDEN_IN_VSIX` cover `.saropa` and `reports`.
- `release.yml` parses as YAML.
- Action versions (`checkout@v7`, `setup-node@v7`, `upload-artifact@v7`, `download-artifact@v8`) exist as tags. `ovsx@1.4.0` exists, requires Node 22 or later, and lists `--trusted-publishing` and `--skip-duplicate` in `publish --help`.

## Unverified

- The workflow has never run successfully on GitHub.
- The Ubuntu `publish` job, the OIDC token exchange and the Open VSX trusted publisher registration are untested.
- Two GitHub runs for tag `v1.5.1` (46726867066 and 46728469345) failed in `check_scan.js` on the runner's 8.3 short temp path. The fix (29d40d6) has not been re-run.
- Tag `v1.5.1` predates that fix; its `build` job uses the tag's own `check_scan.js` and cannot pass. The next release tag is the first real test. Version 1.5.1 on Open VSX needs `--openvsx-local` or a manual upload.
- `--skip-openvsx` now requires `--skip-tag`, including on a dry run, where no tag is pushed.
- The `build` job runs the tag's `npm` scripts with `persist-credentials: false` and no secrets, but `publish.py` runs `npx --yes ovsx@1.4.0` in the OIDC job, so ovsx's transitive dependencies are resolved from npm at run time.
