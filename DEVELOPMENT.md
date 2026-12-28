# Development guide

Maintainer guide. The code is the spec  -  read `index.js` and its header
comments for behavior. This file only records what the code cannot tell you.

## Constraints you must not break

1. **Zero imports.** A linked local bundle resolves from the workspace
   realpath, which has no `node_modules` with `@deepseek-ai/*`. Everything
   runs on injected services (`configEditor`, `llm`) and globals
   (`fetch`, dynamic `import('node:fs')` for the debug file only). Adding a
   package import will fail at load with `MODULE_NOT_FOUND`.
2. **Code and bundle-config changes need an app restart.** The module loader
   caches module jobs by URL, and HMR does not hot-reload linked bundle code.
   After editing `index.js` or `cordis.patch.yml`: restart DSH.
3. **No Config schema export.** Declaring `export const Config` would require
   importing schemastery (see rule 1). Config fields are applied defensively
   in code (`DEFAULTS` + spread).
4. **oMLX is the source of truth.** A manual `contextWindow` that differs
   from `max_model_len` is overwritten on the next matching request. That is
   intentional; document any change.

## DSH facts relied on (not derivable from this repo)

- The pi-ai adapter re-reads profile facts per request, so config edits reach
  the next request without a restart (`dsh-llm-pi-ai` adapter). `contextWindow`
  falls back to `base ?? 1_000_000` when unset (`dsh-llm-pi-ai` catalog).
- `agent/pre-step` fires before the call is prepared and the request is logged
  only afterwards  -  which is why syncing in pre-step fixes the *same* request.
- Hook delivery: `{ global: true }` bypasses context filters in Cordis event
  dispatch; without it the `llm/stream` listener could be excluded.
- `agent/pre-step` returns `PreStepDecision`: `{ kind: 'enter', messages }` or
  `{ kind: 'reject' }`. The load gate returns `reject` (without calling
  `next()`) to cancel a step when the user declines the load confirmation.
- `ctx.userQuestions` is an optional service. `ask({ questions, agent,
  signal })` without `wait`/`timeoutMs` is a settled blocking question (the
  approval-style wait); `ASK_ABORTED` (user stopped the wait) and
  `ASK_TIMED_OUT` (confirmation window expired) are treated as cancel, so
  nothing loads without an explicit confirm. Subagent steps get
  `DELEGATED_CALLER` and fall through to the `onCheckFailure` policy.
- The fork deliberately deviates from practices.md twice: `userQuestions` is
  read with `ctx.get` at event time instead of a hard `inject` (a hard inject
  would deactivate the whole plugin, context sync included, on profiles
  without the service; the gate degrades via `onCheckFailure` instead), and
  there is no `Config` schema export (constraint 1 forbids the schemastery
  import; values stay tunable through the patch row plus `DEFAULTS`).
- A rejected `agent/pre-step` consumes the claimed user prompt: the turn ends
  `blocked` with no failure row and the prompt is not retried (the reject
  path never returns claims to the inbox). Gate cancels therefore look
  silent to the agent; the user must resend.
- `userQuestions` rejects `timeoutMs` above the int32 max with `BAD_TIMEOUT`;
  the gate clamps `confirmTimeoutMs` to 2147483647 before asking.
- oMLX `GET /v1/models/status` reports a boolean `loaded` per model (an
  engine is present) and accepts `Authorization: Bearer` (main key or sub
  key) or `x-api-key`; it answers 503 before the engine pool initializes.

## Pitfalls

- **Never compare against `entry.options.config`** (Loader memory)  -  it goes
  stale after external file edits. Use `configEditor.configuration()`, which
  re-reads from disk.
- **Derive config inside the `edit()` change callback**, never outside: the
  callback receives the freshly reconciled `current`.

## Workflow

1. Edit files here (the profile links this directory via
   `~/.dsh/profiles/<profile>/node_modules/@Kinsman4249/dsh-omlx-context-sync`).
2. Restart DSH.
3. Verify: `omlx-context-sync:` lines in the session log, or with
   `debug: true` the `/tmp/omlx-context-sync-debug.json` snapshot (`build`,
   `trigger`, `stage`, `diskModels`, `listings`, `changes`). `request/context`
   log entries show the window the adapter actually resolved.
4. Control test: set a wrong `contextWindow` in the profile patch file, send
   a message to the oMLX model, confirm the file is corrected and the request
   resolves the corrected value.
5. Load-gate control test: switch the session model to one oMLX reports as
   not loaded, send a message, and confirm the question appears; answer
   Cancel and confirm the step is rejected with no request reaching oMLX;
   answer Load and continue and confirm the request proceeds. With
   `debug: true`, the debug file records `gate-proceed`, `gate-confirm`,
   `gate-decline`, `gate-aborted`, and `gate-fallback` stages.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| Debug file missing / old `build` | Expected with `debug: false` (default); otherwise code changed without restart, or the row is disabled/errored |
| `stage: edited` but value reverts | Another writer (GUI/user) overwrote; check who edited |
| Sync works but GUI shows old window | GUI reads per request; check the `request/context` log value |
| HTTP 409 from oMLX right after a limit change | oMLX reloads the model when `max_model_len` changes; not a plugin failure |
| Load gate never asks | `loadGate: false`, the model is already loaded, or the `onCheckFailure` policy is silently proceeding - check the `gate-*` debug stages |
| Gate skips with HTTP 401/403 | the `apiKeyEnv` variable is not set in the DSH host process environment |
| Gate skips with HTTP 404 | the oMLX build predates `/v1/models/status`; point `statusPath` at a supported build or set `loadGate: false` |
| Cancel seems to do nothing / the prompt vanished | DSH design: a rejected step ends the turn `blocked`, consumes the prompt, and shows no failure row - resend to retry |

Warning texts themselves are actionable (they name the missing row/provider or
list available rows)  -  read the session log first.

## Publishing

Published at `https://github.com/nuoiosa/dsh-omlx-context-sync` (git spec
`github:nuoiosa/dsh-omlx-context-sync`) and on npm as
`@nuoiosa/dsh-omlx-context-sync`. Release flow: bump version + CHANGELOG,
commit, tag, push, `npm publish`. See `LINKS.md` for the full link index.
After any rename/re-publish, existing installs must be reinstalled (the row
references the package name).

This fork is distributed from GitHub (see the README install directions), is
not published to npm, and fork releases follow CHANGELOG.md.
