# oMLX context sync

oMLX context sync is a [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) bundle that keeps the `contextWindow` of the models configured for the oMLX provider in line with what the local oMLX server actually serves. oMLX reports each model's capacity as `max_model_len` in `GET /v1/models`. DSH does not read that field: a configured model without an explicit `contextWindow` falls back to the default 1,000,000 tokens, which can be far larger than the real window (for example 300,000). The plugin checks right before each request routed to the oMLX provider and updates only the `contextWindow` of models already listed in the provider config, so compaction and overflow detection use the real window.

Package name: `@Kinsman4249/dsh-omlx-context-sync` (upstream package `@nuoiosa/dsh-omlx-context-sync`).

## Changes in this fork

- Package renamed to `@Kinsman4249/dsh-omlx-context-sync`; bundle row name in `cordis.patch.yml`, package metadata, and README install commands updated.
- README rewritten English-only in direct practical voice; the Russian mirror section was dropped and all English upstream content is covered here.
- Template scaffolding added: `.github/workflows/release.yml` (bundles `.tar.gz` and `.zip` release assets), `lint-ascii.yml`, issue templates, PR template, `.gitattributes`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, and `SECURITY.md`.
- Added `AGENTS.md` with fork identity, pinned upstream commit, update rules, boundaries, and the malware-review directive.
- Pinning setup: the fork is pinned at upstream commit `be233b0`, package version `1.2.0`. See Pinning for cybersecurity.
- Upstream behavior is unchanged so far: this fork adds normalization only, no local behavior changes. A future fork feature (a loaded-model warning for oMLX requests) is planned but not implemented; nothing here claims it.
- Release history and tags are in [CHANGELOG.md](CHANGELOG.md).

## Upstream

Upstream source: [nuoiosa/dsh-omlx-context-sync](https://github.com/nuoiosa/dsh-omlx-context-sync). Upstream npm package: `@nuoiosa/dsh-omlx-context-sync` (https://www.npmjs.com/package/@nuoiosa/dsh-omlx-context-sync). This repo is a direct GitHub fork; upstream attribution is kept in this README, the CHANGELOG, and the git history.

## Pinning for cybersecurity

This repo pins upstream fork [nuoiosa/dsh-omlx-context-sync](https://github.com/nuoiosa/dsh-omlx-context-sync) at commit `be233b0b22f4d803458d0158f9650fbd36d99367` (package version `1.2.0`) for cybersecurity reasons. The automated tooling chain checks downloaded upstream code to prevent upstream attacks, and the local repo keeps the reviewed upstream version fixed. Local changes on top of the pinned upstream are normalization only (package rename, English-only README, template scaffolding, AGENTS.md); upstream code and behavior are unchanged.

## DSH compatibility

Nothing has been personally tested on this fork yet, so no DSH version is claimed. The table below lists only versions regression-tested on the fork changes; it gains a row after each personal test:

| DSH version | Release/branch to use | Verification notes |
|---|---|---|
| none yet | `main` | No personal testing yet; no compatibility claim |

## Install

Requires a DSH profile whose pi-ai provider row (`llm-pi-ai`) configures the oMLX provider (key `omlx`).

### Direct from GitHub (no clone needed)

- DSH UI: Plugins -> Add plugin -> Git repository, paste `https://github.com/Kinsman4249/dsh-omlx-context-sync.git`.
- CLI: `dsh plugin --profile <profile> add github:Kinsman4249/dsh-omlx-context-sync`.

### From a local clone

```bash
git clone https://github.com/Kinsman4249/dsh-omlx-context-sync.git <path-to-repo>
dsh plugin --profile <profile> add <path-to-repo>
```

Or use `plugin_manager install_bundle` with the absolute repo path.

Installs with default settings (`providerId: omlx`, `entryId: llm-pi-ai`); to use different keys, override the row's config in your profile patch. Config and code changes to this plugin take effect after an app restart.

## Use

- The check runs right before each request routed to the oMLX provider; nothing happens in the background. A changed oMLX limit takes effect from the next request.
- Only the `contextWindow` of models already listed in the provider config is updated. Models are never added, and no other config fields are touched.
- If oMLX is unreachable, the request proceeds with the current value.
- Reported `max_model_len` values outside the sanity range (default 1,024-8,000,000) are ignored - the model keeps its current window.

### Limitations

- oMLX is the source of truth: a manually chosen `contextWindow` that differs from the server's `max_model_len` is overwritten on the next matching request.
- Only the pi-ai provider plugin row is supported (the row that materializes `providers` entries).
- oMLX reloads the model when `max_model_len` changes; requests during the reload are answered with HTTP 409 by the server (not a plugin failure).

Maintainer docs: [DEVELOPMENT.md](DEVELOPMENT.md).

## Configuration

The bundle row accepts these config fields:

| Field | Default | Meaning |
| --- | --- | --- |
| `entryId` | `llm-pi-ai` | Profile patch row that holds the provider config |
| `providerId` | `omlx` | Provider key inside that row; also the request route filter |
| `requestTimeoutMs` | `2000` | Listing request timeout |
| `minContextWindow` | `1024` | Reported `max_model_len` below this is ignored |
| `maxContextWindow` | `8000000` | Reported `max_model_len` above this is ignored |
| `skipWindowMs` | `2000` | Skip a re-check within this many ms after a successful check |
| `errorBackoffMs` | `5000` | Longer backoff window after a failed check |
| `debug` | `false` | Write per-check diagnostics to `/tmp/omlx-context-sync-debug.json` |

The shipped default row (`cordis.patch.yml`):

```yaml
- insert:
    - id: omlx-context-sync
      name: '@Kinsman4249/dsh-omlx-context-sync'
      config:
        providerId: omlx
        entryId: llm-pi-ai
```

## License

MIT. See [LICENSE](https://github.com/Kinsman4249/dsh-omlx-context-sync/blob/main/LICENSE). Upstream work is Copyright (c) 2026 nuoiosa (MIT); this fork's copyright line and package author are Ethan Antonio (Kinsman4249), with upstream attribution kept in this README and the CHANGELOG.

## Community

- [CONTRIBUTING.md](./CONTRIBUTING.md) - how to report bugs, propose features, and submit changes.
- [SECURITY.md](./SECURITY.md) - how to report a vulnerability.
- [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md) - the standards this project holds contributors to.