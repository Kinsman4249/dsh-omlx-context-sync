# Changelog

All notable changes to this repository are documented in this file.

The format follows [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.5.0] - 2026-12-31

### Changed

- Local package version now tracks release tags (1.4.1 for v1.4.1); release workflow validates and stamps npm plugin versions.

## [1.4.1] - 2026-12-29

### Changed

- Regression-tested on DSH 0.4.0-rc.2 macOS desktop on 2026-12-29 and added the rc.2 row to the README DSH compatibility table.

## [1.4.0] - 2026-12-29

### Added

- Chinese locale display metadata (`locale/zh.json`).

## [1.3.0] - 2026-12-28

### Added

- Added `AGENTS.md` with fork identity, pinned upstream commit and package version, verify/install commands with generic placeholders, update rules, boundaries, and the standing malware-review directive.
- Added template scaffolding: `.github/workflows/release.yml` (bundles `.tar.gz` and `.zip` release assets), `lint-ascii.yml`, issue templates, PR template, `.gitattributes`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, and `SECURITY.md`.
- Added the gitignored `handoff.md` session-note stub entry to `.gitignore`.
- Added the loaded-model gate (fork feature): agent steps routed to the oMLX
  provider check `GET {baseURL}{statusPath}` first; when the selected model is
  not loaded, `ctx.userQuestions` asks for confirmation and declining,
  aborting, or timing out rejects the step so the resident model is not
  evicted. New config: `loadGate`, `statusPath`, `onCheckFailure`,
  `confirmTimeoutMs`. Pure gate helpers are unit-tested
  (`node --test test/*.test.mjs`).
- Added the DSH 0.4.0-rc.1 desktop compatibility row and updated troubleshooting/build marker (BUILD v9).

### Changed

- Renamed the package to `@Kinsman4249/dsh-omlx-context-sync`; updated the bundle row name in `cordis.patch.yml`, package metadata (author, repository, homepage, bugs), and the `icon` field wiring in `package.json`.
- Rewrote README.md English-only: dropped the Russian mirror section, and added Changes in this fork, Upstream attribution, Pinning for cybersecurity, a DSH compatibility table (no personal testing yet), generic install directions, and the upstream configuration table.
- Set the LICENSE copyright line to Ethan Antonio (Kinsman4249) and package.json author to Kinsman4249, keeping MIT and upstream attribution.
- Reformatted the upstream release headings to Keep a Changelog form (`## [x.y.z] - date`) and normalized non-ASCII characters in the Markdown docs.
- Upstream context-sync behavior is unchanged; the loaded-model gate is
  additive and off-switchable via `loadGate: false`.

### Fixed

- Resolved the oMLX API key through DSH's credentials service for /v1/models context sync and /v1/models/status load-gate calls, so authenticated oMLX servers no longer return 401.

## [1.2.0] - 2026-12-12

- Published to npm as `@nuoiosa/dsh-omlx-context-sync` (package and bundle
  patch row renamed from `@local/omlx-context-sync`; installs that reference
  the old name must reinstall).
- README install sections now include the npm spec next to the git spec.

## [1.1.1] - 2026-12-12

- Code-hygiene refactor: the check loop is split into three focused pieces -
  `resolveTarget` (locate the profile row and provider), `computeChanges`
  (pure diff between configured models and the server listing), and
  `applyWindowChanges` (write through `edit()`). No behavior change.
- The entry-replacement retry no longer depends on DSH error wording: any
  `edit()` failure now retries once with a re-fetched row, since the change
  callback re-derives from disk and is idempotent.
- Skip and backoff windows are now config: `skipWindowMs` (default 2000) and
  `errorBackoffMs` (default 5000) replace the previous hard-coded values.

## [1.1.0] - 2026-12-08

- Diagnostics are now opt-in: new `debug` config field (default `false`)
  controls the per-check `/tmp/omlx-context-sync-debug.json` file.
- Sanity guard: reported `max_model_len` values outside
  `minContextWindow`..`maxContextWindow` (default 1024..8000000) are ignored
  with a one-time warning instead of being written to the profile.
- Misconfiguration now logs a one-time actionable warning (missing profile
  row, missing provider models, missing baseURL) instead of failing silently.
- Added CHANGELOG, Discover detail page (`docs/DETAIL.md` + preview image),
  and the awesome-list badge in the README.
- Locale descriptions updated: the plugin checks at request time, it does
  not poll on an interval.

## [1.0.0] - 2026-12-06

- Initial release: request-time `contextWindow` sync for configured oMLX
  provider models, driven by `agent/pre-step` and `llm/stream` waterfall
  hooks with a small debounce and in-flight dedup.
