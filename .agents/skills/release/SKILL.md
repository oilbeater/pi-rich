---
name: release
description: >-
  End-to-end release workflow for pi-rich: audit git history since the last tag,
  update CHANGELOG.md and README.md as needed, verify GitHub auth, run tests and
  dry-run checks, bump version, commit and tag in git, push to origin, create a
  GitHub Release, and monitor GitHub Actions OIDC trusted publishing to npm.
  Use when the user asks to publish, cut a release, bump a version
  (patch/minor/major/x.y.z), or release to npm/GitHub.
---

# Release Workflow (`pi-rich`)

Follow this procedure whenever the user asks to release or publish a new version of `pi-rich`.

The release automation lives in [scripts/release.mjs](../../../scripts/release.mjs) (`npm run release -- <bump> [options]`) and pairs with [.github/workflows/release.yml](../../../.github/workflows/release.yml), which publishes to npm via **Trusted Publishing (OIDC)** when a `v*` tag is pushed — no browser 2FA prompt or static `NPM_TOKEN` required.

## 1. Audit Git History and Docs

Inspect the repository state and every change since the last release tag:

```bash
git status -s
LAST_TAG=$(git describe --tags --abbrev=0)
git log "${LAST_TAG}..HEAD" --oneline --stat
```

Verify documentation is accurate before cutting the release:

1. **Extensions & metadata**: Check that `package.json` (`pi.extensions`, `description`) and `README.md` match the actual files and behavior under `extensions/`.
2. **`CHANGELOG.md`**: Read `CHANGELOG.md` and compare `## [Unreleased]` against `git log ${LAST_TAG}..HEAD`.
   - Ensure every user-facing net change since `$LAST_TAG` is listed concisely under `## [Unreleased]`.
   - Summarize net changes only — omit intermediate fixups and internal dev-only files not shipped in the npm tarball (only `extensions`, `README.md`, `CHANGELOG.md`, `LICENSE`, `package.json` are published).
   - If `CHANGELOG.md` or `README.md` needs updates, edit them, run `npm test`, and commit the documentation update (`docs: update changelog`) so the working tree is clean before running the release script.
3. **Uncommitted work**: If other unrelated changes exist in the working tree, clarify with the user whether to commit or stash them before releasing.

## 2. Determine Version and Verify Auth

1. Determine `<bump>` (`patch`, `minor`, `major`, or explicit semver like `0.2.0` / `0.2.0-beta.1`) from the user's request. If unspecified, recommend a semver bump based on the unreleased changes and confirm.
2. Check branch and GitHub CLI authentication:

```bash
git rev-parse --abbrev-ref HEAD
gh auth status
```

- **Branch**: Releases run from `main` by default (pass `--allow-branch` only if explicitly requested).
- **GitHub auth**: `gh` is used to create the GitHub Release and watch the `release.yml` workflow run. If `gh auth status` fails, inform the user to run `gh auth login` (or pass `--no-github --no-watch`).
- **Local npm fallback (`--local`)**: Only check `npm whoami` if the user explicitly asks to publish locally via `--local`.

## 3. Dry-Run Validation

Run a dry run before mutating files, git history, or npm:

```bash
npm run release -- <bump> --dry-run
```

Confirm that:
- `git fetch origin --tags` succeeds and `main` is not behind `origin/main`.
- `npm test` (`tsc --noEmit && vitest run`) passes completely.
- `npm pack --dry-run` contains only the expected package files.
- The version bump, npm dist-tag (`latest` or `next` for prereleases), and extracted release notes look right.

## 4. Execute Release

Run the release script:

```bash
npm run release -- <bump> --yes
```

Optional flags:
- `--no-github`: skip `gh release create`
- `--no-watch`: do not wait for `gh run watch` after pushing
- `--allow-branch`: release from a branch other than `main`
- `--local`: publish from this machine via `npm publish` instead of GitHub Actions (supports `--tag <tag>` and `--otp <code>`)

Default (Trusted Publishing) execution order:
1. Bumps `package.json` and `package-lock.json` via `npm version <ver> --no-git-tag-version`.
2. Archives `## [Unreleased]` in `CHANGELOG.md` into `## [<ver>] - YYYY-MM-DD` while keeping an empty `## [Unreleased]` heading at the top.
3. Commits `chore: release v<ver>` and creates annotated tag `v<ver>`.
4. Pushes `<branch>` and `v<ver>` to `origin`, triggering `.github/workflows/release.yml`.
5. Creates a GitHub Release (`gh release create v<ver>`) using the archived changelog notes (`--prerelease` if version contains `-`).
6. Watches the `release.yml` GitHub Actions workflow (`gh run watch --exit-status`) until `npm publish --provenance --access public` succeeds.

### Troubleshooting

- **GitHub Actions publish fails with `404` / `ENEEDAUTH` / `E422`**: Ensure Trusted Publisher is configured on `https://www.npmjs.com/package/pi-rich/access` for GitHub Actions (`oilbeater` / `pi-rich` / `release.yml`, no environment). Once fixed, re-run the failed workflow job (`gh run rerun <run-id> --failed`).
- **Local fallback (`--local`) hits browser 2FA**: Keep the command running in the background and share the `https://www.npmjs.com/auth/cli/...` URL with the user to approve. If local `npm publish` fails before `git push`, roll back with `git tag -d v<ver> && git reset --hard HEAD~1`.

## 5. Verify and Report

After the script exits `0`:

1. Read `CHANGELOG.md` to confirm `## [<ver>] - YYYY-MM-DD` and an empty `## [Unreleased]` section are formatted cleanly.
2. Check `git status -s` is clean.
3. Report a concise summary containing:
   - Published npm package and version (`pi-rich@<ver>`, via GitHub Actions OIDC with provenance)
   - Release commit hash and git tag (`v<ver>`) pushed to `origin`
   - GitHub Release URL (or note if skipped)
   - Confirmation that `CHANGELOG.md` was updated
