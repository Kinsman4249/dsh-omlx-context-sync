# oMLX context sync

oMLX context sync is a [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) bundle that keeps the `contextWindow` of the models configured for the oMLX provider in line with what the local oMLX server actually serves. oMLX reports each model's capacity as `max_model_len` in `GET /v1/models`. DSH does not read that field: a configured model without an explicit `contextWindow` falls back to the default 1,000,000 tokens, which can be far larger than the real window (for example 300,000). The plugin checks right before each request routed to the oMLX provider and updates only the `contextWindow` of models already listed in the provider config, so compaction and overflow detection use the real window.

Package name: `@Kinsman4249/dsh-omlx-context-sync` (upstream package `@nuoiosa/dsh-omlx-context-sync`).

## Changes in this fork

- Package renamed to `@Kinsman4249/dsh-omlx-context-sync`; bundle row name in `cordis.patch.yml`, package metadata, and README install commands updated.
- README rewritten English-only in direct practical voice; the Russian mirror section was dropped and all English upstream content is covered here.
- Template scaffolding added: `.github/workflows/release.yml` (bundles `.tar.gz` and `.zip` release assets), `lint-ascii.yml`, issue templates, PR template, `.gitattributes`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, and `SECURITY.md`.
- Added `AGENTS.md` with fork identity, pinned upstream commit, update rules, boundaries, and the malware-review directive.
- Pinning setup: the fork is pinned at upstream commit `be233b0`, upstream package version `1.2.0`. See Pinning for cybersecurity.
- Added the loaded-model gate (fork feature, since v1.3.0): before an agent step whose selected oMLX model is not loaded on the server, DSH asks you to confirm; declining rejects the step so the resident model is not evicted. See Loaded-model gate below.
- Fixed authenticated oMLX calls: the context-sync listing (`GET /v1/models`) and the load-gate status check (`GET /v1/models/status`) resolve the provider API key through DSH's credentials service (the `apiKeyEnv` credential ref) before falling back to the process environment, and send `Authorization: Bearer` when a key resolves. Build marker is `BUILD v9`.
- Upstream context-sync behavior is unchanged; the gate is additive.
- Release history and tags are in [CHANGELOG.md](CHANGELOG.md).

## Upstream

Upstream source: [nuoiosa/dsh-omlx-context-sync](https://github.com/nuoiosa/dsh-omlx-context-sync). Upstream npm package: `@nuoiosa/dsh-omlx-context-sync` (https://www.npmjs.com/package/@nuoiosa/dsh-omlx-context-sync). This repo is a direct GitHub fork; upstream attribution is kept in this README, the CHANGELOG, and the git history.

## Pinning for cybersecurity

This repo pins upstream fork [nuoiosa/dsh-omlx-context-sync](https://github.com/nuoiosa/dsh-omlx-context-sync) at commit `be233b0b22f4d803458d0158f9650fbd36d99367` (upstream package version `1.2.0`) for cybersecurity reasons. The automated tooling chain checks downloaded upstream code to prevent upstream attacks, and the local repo keeps the reviewed upstream version fixed. Local changes on top of the pinned upstream are the normalization (package rename, English-only README, template scaffolding, AGENTS.md) plus the loaded-model gate feature and credential resolution for listing/status requests (BUILD v9; tests in `test/load-gate.test.mjs` and `test/credentials.test.mjs`); upstream context-sync behavior is unchanged.

## DSH compatibility

The table below lists only versions personally tested on the fork changes; it gains a row after each personal test:

| DSH version | Release/branch to use | Verification notes |
|---|---|---|
| 0.4.0-rc.2 (desktop profile) | `main` | Tested 2026-12-29. Plugin row active. Live `GET /v1/models` and `GET /v1/models/status` with credential ref `OMLX_API_KEY` returned HTTP 200; configured context windows match the server listing. `node --test test/*.test.mjs`: 17/17 pass. Caveat: interactive load-gate confirmation UI not exercised in this run. |
| 0.4.0-rc.1 (desktop profile) | `main` | Tested 2026-12-28. Plugin row fiber-active. Live `GET /v1/models` and `GET /v1/models/status` with the key stored under credential ref `OMLX_API_KEY` returned HTTP 200; the running host still received 401 from both endpoints before a restart because the module loader cached the old code. `node --test test/*.test.mjs`: 17/17 pass. Caveat: the interactive confirmation UI and the post-edit Host restart were not exercised in this test. |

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

## Loaded-model gate

Fork feature (since v1.3.0). oMLX loads a model on demand, and when memory is
short it evicts the resident model to make room. The gate checks, right before
each agent step routed to the oMLX provider, whether the selected model is
already loaded on the server (`GET {baseURL}{statusPath}`, a boolean `loaded`
per model, Bearer key resolved from the provider's inline `apiKey`, the DSH
credentials service ref named by `apiKeyEnv`, or the process environment).

- If the selected model is loaded, the step proceeds untouched.
- If it is not loaded, DSH asks you: "Load and continue" sends the request and
  lets oMLX load it (the resident model may be evicted, or the load may be
  refused with 507); "Cancel" rejects the step and keeps the server as it is.
  Timeout, abort, or a skipped question all count as cancel - nothing loads
  without an explicit confirm.
- A rejected step ends the turn as `blocked` with no reply and no failure row,
  and the prompt is consumed rather than retried: after declining or a
  timeout, resend the message to try again.
- Matching covers model ids, `model_alias`, and `additional_aliases`.
- The gate covers agent steps only. Maintenance calls outside steps (for
  example compaction) are not gated, and subagent steps cannot show the
  question (they follow the `onCheckFailure` policy).
- When loaded state cannot be determined (server down, HTTP error, model not
  listed, missing services), `onCheckFailure: proceed` (default) lets the
  request through with a one-time warning; `block` rejects the step instead.

The listing and status keys resolve the same way: an inline provider `apiKey`
wins, otherwise `apiKeyEnv` (for example `OMLX_API_KEY`) is resolved as a
credential reference through DSH's credentials service (`ctx.get('credentials')`),
then falls back to the process environment variable of that name. The key is
never logged. `baseURL` is expected to include `/v1`, as the context sync
requires. While the status endpoint keeps failing, the gate backs off for
`errorBackoffMs` instead of stalling every step.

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
| `loadGate` | `true` | Gate agent steps on the selected model being loaded (fork) |
| `statusPath` | `/models/status` | Loaded-state endpoint path appended to `baseURL` (fork) |
| `onCheckFailure` | `proceed` | `proceed` (fail open) or `block` when loaded state cannot be determined (fork) |
| `confirmTimeoutMs` | `0` | Confirmation wait in ms; `0` waits indefinitely, expiry counts as cancel; values above 2147483647 are clamped (fork) |
| `debug` | `false` | Write per-check diagnostics to `/tmp/omlx-context-sync-debug.json` |

The shipped default row (`cordis.patch.yml`):

```yaml
- insert:
    - id: omlx-context-sync
      name: '@Kinsman4249/dsh-omlx-context-sync'
      config:
        providerId: omlx
        entryId: llm-pi-ai
        loadGate: true
        statusPath: /models/status
        onCheckFailure: proceed
        confirmTimeoutMs: 0
```

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| HTTP 401/403 from oMLX on the listing or status request | The API key did not resolve or was rejected. The plugin uses an inline provider `apiKey` first, then resolves `apiKeyEnv` as a credential reference through DSH's credentials service (`ctx.get('credentials')`), then falls back to the DSH host process environment. Store the key in DSH credentials under that ref (or export the env var in the host process) and make sure `apiKeyEnv` names it. |
| Code or bundle-config edits do not take effect (old `BUILD` marker, old 401 behavior) | Linked bundle code is cached by the module loader and HMR does not hot-reload it. Restart DSH after editing `index.js` or the bundle config. |
| Load gate never asks | `loadGate: false`, the model is already loaded, or the `onCheckFailure` policy is silently proceeding - check the `gate-*` debug stages. |
| Gate skips with HTTP 404 | The oMLX build predates `/v1/models/status`; point `statusPath` at a supported build or set `loadGate: false`. |
| Cancel seems to do nothing / the prompt vanished | DSH design: a rejected step ends the turn `blocked`, consumes the prompt, and shows no failure row - resend to retry. |

## License

MIT. See [LICENSE](https://github.com/Kinsman4249/dsh-omlx-context-sync/blob/main/LICENSE). Upstream work is Copyright (c) 2026 nuoiosa (MIT); this fork's copyright line and package author are Ethan Antonio (Kinsman4249), with upstream attribution kept in this README and the CHANGELOG.

## Community

- [CONTRIBUTING.md](./CONTRIBUTING.md) - how to report bugs, propose features, and submit changes.
- [SECURITY.md](./SECURITY.md) - how to report a vulnerability.
- [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md) - the standards this project holds contributors to.
