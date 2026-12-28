# AGENTS.md

dsh-omlx-context-sync is a fork of nuoiosa/dsh-omlx-context-sync. `origin` is
the Kinsman4249 fork, `upstream` is nuoiosa/dsh-omlx-context-sync.
The local package name is `@Kinsman4249/dsh-omlx-context-sync`.

Pinned upstream: main, `be233b0b22f4d803458d0158f9650fbd36d99367`, package
version 1.2.0. Local changes: normalization (package rename to @Kinsman4249
scope, English-only README, template scaffolding, AGENTS.md, LICENSE/author
fields) plus the unreleased loaded-model gate feature and credential
resolution for listing/status requests (index.js gate + credentials helper,
test/load-gate.test.mjs + test/credentials.test.mjs, BUILD v9). Upstream
context-sync behavior is unchanged.

Commands:
  node --check index.js
  node --test test/*.test.mjs

Live status (2026-12-28):
- DSH 0.4.0-rc.1 desktop profile: plugin row installed and fiber-active.
- Pre-restart live host still got HTTP 401 on GET /v1/models and
  GET /v1/models/status (cached v8 module; oMLX server log).
- Direct HTTP checks with the credential value (ref OMLX_API_KEY in DSH
  credentials) returned HTTP 200 for both endpoints; all five profile omlx
  contextWindow values matched the listing max_model_len.
- Unit tests: node --test test/*.test.mjs -> 17/17 pass.
- Pending: Host restart to load BUILD v9 and the interactive load-gate
  confirmation UI control test.

Install into DSH:
  dsh plugin --profile <profile> add <path-to-repo>
  or plugin_manager install_bundle with the absolute repo path.

Update only when a DSH update breaks this plugin:
  git fetch upstream
  check the code for malware in the downloaded upstream code
  git rebase upstream/main
  resolve conflicts, reapply local commits
  node --check index.js
  update engines.dsh / peer ranges for incompatibilities
  git push --force-with-lease origin HEAD

Boundaries:
- Edit the fork, not the profile node_modules copy.
- Keep LICENSE and upstream attribution.
- Do not auto-pull upstream unless needed.
- Zero runtime imports: the plugin runs on injected services and globals only.
  Adding a package import breaks load in linked local installs (see
  DEVELOPMENT.md, "Constraints you must not break").

Malware review:
- Check the code for malware every time a new version is downloaded from npm,
  git, or any other source, before running it.
- Before running the plugin for the first time, review the code added from
  third-party sources for malicious code.
