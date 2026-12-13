# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-12

### Added

- CLI `action-pin-guard [path]`: scans `.github/workflows/*.yml` / `*.yaml` by default,
  or a single workflow file passed as an argument.
- Check `unpinned-action`: `uses:` refs that are not a full 40-character commit SHA
  (tags such as `v4` and short SHAs are reported).
- Check `floating-ref`: refs pointing at `main` / `master` / `latest` / `HEAD`,
  reported at the higher `CRITICAL` severity.
- Check `missing-permissions`: workflows without a top-level `permissions` block.
- Check `broad-permissions`: `permissions: write-all` and overly wide `write` scopes.
- Check `unpinned-docker`: advisory warning for `docker://` refs without a `sha256` digest.
- Local actions (`uses: ./...`) are recognised and never reported; `docker://` refs
  are handled separately so they are never misclassified as remote actions.
- Config file `.action-pin-guard.json` with `allowlist`, `ignorePermissionsCheck` and
  `failOn`; `--config` for an explicit path and `--fail-on` CLI override.
- Output formats `--format text` (default), `--format json`, `--format markdown`.
- Exit codes: 1 for findings at/above the `failOn` threshold, 0 for clean runs,
  2 for argument or file errors.
- `--step-summary [path]` to append a Markdown report to a step-summary file
  (uses `GITHUB_STEP_SUMMARY` when the value is omitted).
- GitHub Action (`action.yml`, composite): inputs `path`, `fail-on`, `format`,
  writes the Markdown report to `$GITHUB_STEP_SUMMARY`.
- `Dockerfile` for containerised scans.
- `examples/bad.yml` and `examples/fixed.yml` for smoke testing.
- Unit tests for SHA detection, floating refs, local/docker handling, permissions,
  allowlist, all three output formats and exit codes.
