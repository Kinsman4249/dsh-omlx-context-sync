/**
 * oMLX context sync — request-time trigger.
 *
 * Keeps the `contextWindow` of the models configured for the oMLX provider in
 * line with what the local oMLX server actually serves. Instead of polling on
 * an interval, the sync runs when a request is about to be sent:
 *
 * - `agent/pre-step` (waterfall) fires before a step's call is prepared, so
 *   the very request that follows an oMLX change already resolves the
 *   corrected window — no one-request lag.
 * - `llm/stream` (waterfall) is the catch-all for oMLX calls made outside
 *   agent steps (e.g. compaction); both triggers share one in-flight check
 *   and skip when a check just completed.
 *
 * Detection reads the profile patch file from disk through the config editor's
 * `configuration()` view (fresh, independent of Loader in-memory state);
 * updates go through `edit()`, which re-reconciles from disk, validates,
 * writes atomically, and restarts only the provider fiber. Models missing
 * from the listing are never touched, and no model is added. Reported
 * `max_model_len` values outside [minContextWindow, maxContextWindow] never
 * reach the profile (sanity guard).
 *
 * Zero imports by design: a linked local bundle must not rely on resolving
 * @deepseek-ai packages from the workspace, so everything here runs on
 * injected services (configEditor) and Node globals (fetch).
 *
 * v7: code-hygiene refactor — runSync split into resolveTarget /
 * computeChanges / applyWindowChanges; the entry-replacement retry no longer
 * depends on DSH error wording (any edit() failure retries once); skip and
 * backoff windows are config (skipWindowMs / errorBackoffMs). Behavior is
 * otherwise unchanged.
 *
 * Fork (Kinsman4249): adds the loaded-model gate on top of upstream v1.2.0.
 * Before an agent step whose selected model routes to the oMLX provider, the
 * gate reads GET {baseURL}{statusPath} (oMLX reports a boolean `loaded` per
 * model) and, when the selected model is not loaded, asks the user through
 * ctx.userQuestions whether to load it anyway - loading may evict the
 * resident model when memory is short. Confirm proceeds with the step;
 * decline, abort, timeout, or an unanswered question rejects it. Whenever
 * loaded state cannot be determined, onCheckFailure decides ('proceed' by
 * default, fail open like the upstream sync).
 *
 * v8: loaded-model gate (fork feature) - see the runLoadGate block. Upstream
 * context-sync behavior is unchanged.
 *
 * v9: credential resolution - the listing (GET /v1/models) and loaded-state
 * (GET /v1/models/status) requests resolve the provider API key through DSH's
 * optional credentials service (ctx.get('credentials').resolve(apiKeyEnv))
 * before falling back to the process environment, so authenticated oMLX
 * servers no longer answer 401. The key is never logged.
 */

const DEFAULTS = {
  /** Profile patch row whose config holds the provider (the pi-ai provider plugin). */
  entryId: 'llm-pi-ai',
  /** Provider key inside that row's `providers` map; also the request route filter. */
  providerId: 'omlx',
  /** Milliseconds before a listing request is abandoned (localhost: generous). */
  requestTimeoutMs: 2000,
  /** Write per-check diagnostics to /tmp/omlx-context-sync-debug.json. */
  debug: false,
  /** Sanity guard: reported max_model_len below this is ignored. */
  minContextWindow: 1024,
  /** Sanity guard: reported max_model_len above this is ignored. */
  maxContextWindow: 8000000,
  /** Skip a re-check within this many ms after a successful check. */
  skipWindowMs: 2000,
  /** Longer backoff window after a failed check. */
  errorBackoffMs: 5000,
  /** Fork: gate agent steps on the selected model being loaded on oMLX. */
  loadGate: true,
  /** Fork: loaded-state endpoint path appended to baseURL (ends in /v1). */
  statusPath: '/models/status',
  /** Fork: 'proceed' (fail open) or 'block' when loaded state is unknown. */
  onCheckFailure: 'proceed',
  /** Fork: confirmation wait in ms; 0 waits indefinitely, expiry = cancel. */
  confirmTimeoutMs: 0,
}

/** Build marker written into diagnostics; bump together with the release. */
const BUILD = 'v9'

const DEBUG_FILE = '/tmp/omlx-context-sync-debug.json'

// credentials is read optionally through ctx.get in the key resolver, not
// injected: a profile without the service still loads this plugin and falls
// back to the process environment.
export const inject = ['configEditor', 'llm']

async function writeDebug(payload) {
  try {
    const fs = await import('node:fs')
    fs.writeFileSync(DEBUG_FILE, JSON.stringify({ ...payload, time: new Date().toISOString() }, null, 2))
  } catch {
    /* diagnostics are best-effort */
  }
}

function log(ctx, level, message) {
  try {
    const text = 'omlx-context-sync: ' + message
    if (level === 'info') ctx.logger?.info?.(text)
    else if (level === 'warn') ctx.logger?.warn?.(text)
    else ctx.logger?.debug?.(text)
  } catch {
    /* logging is best-effort */
  }
}

/**
 * Fetch the oMLX listing. `headers` is an optional request-header object (see
 * buildAuthHeaders); without it the request stays unauthenticated, which keeps
 * open local servers working. Exported for the unit tests.
 */
export async function fetchListings(baseURL, timeoutMs, minContext, maxContext, warn, headers) {
  const url = String(baseURL).replace(/\/+$/, '') + '/models'
  const requestHeaders = headers !== undefined && headers !== null && typeof headers === 'object' ? headers : {}
  const response = await fetch(url, { headers: requestHeaders, signal: AbortSignal.timeout(timeoutMs) })
  if (!response.ok) throw new Error('listing request failed with HTTP ' + response.status)
  const body = await response.json()
  const rows = Array.isArray(body?.data) ? body.data : []
  const listings = new Map()
  for (const row of rows) {
    if (!row || typeof row.id !== 'string' || row.id.length === 0) continue
    const length = row.max_model_len
    if (!Number.isInteger(length) || length <= 0) continue
    if (length < minContext || length > maxContext) {
      // Implausible values never reach the profile; the model keeps its
      // configured window until the server reports a sane one.
      warn(`guard:${row.id}`, `ignoring implausible max_model_len ${length} for model "${row.id}" (allowed ${minContext}..${maxContext})`)
      continue
    }
    listings.set(row.id, length)
  }
  return listings
}

/**
 * Pure diff between the profile's configured models and the server listing.
 * No DSH, no network, no side effects — plain data in, plain data out.
 * Returns one entry per model whose contextWindow differs from the listing.
 */
function computeChanges(models, listings) {
  const changes = []
  for (const model of Array.isArray(models) ? models : []) {
    if (!model || typeof model !== 'object') continue
    const reported = listings.get(model.id)
    if (reported !== undefined && reported !== model.contextWindow) {
      changes.push({ id: model.id, from: model.contextWindow ?? null, to: reported })
    }
  }
  return changes
}

function formatChanges(changes) {
  return changes.map((change) => `${change.id}: ${change.from ?? 'unset'} -> ${change.to}`).join('; ')
}

/**
 * Locate the profile row and its oMLX provider block. Returns
 * `{ reason: null, row, provider, baseURL }` on success, or a reason code
 * plus whatever detail the caller needs for an actionable warning.
 */
function resolveTarget(editor, cfg) {
  const rows = editor.configuration()
  const row = rows.find((candidate) => candidate.entry?.options?.id === cfg.entryId)
  if (row === undefined) {
    const rowIds = rows.map((candidate) => candidate.entry?.options?.id).filter(Boolean)
    return { reason: 'no-row', rowIds }
  }
  const provider = row.override?.providers?.[cfg.providerId]
  if (provider === undefined || !Array.isArray(provider.models)) {
    return { reason: 'no-provider', row, overrideKeys: Object.keys(row.override ?? {}) }
  }
  const baseURL = provider.baseURL ?? provider.baseUrl
  if (typeof baseURL !== 'string' || baseURL.length === 0) {
    return { reason: 'no-baseurl', row, provider }
  }
  return { reason: null, row, provider, baseURL }
}

/**
 * Apply the listing to the profile through `edit()`. The change callback
 * re-derives everything from the freshly reconciled `current`, so it is
 * idempotent: if a concurrent disk edit landed between our read and the
 * write and `edit()` throws on the stale entry, one retry with a re-fetched
 * row fixes it. A persistent error (bad config, locked file) simply throws
 * again on the retry — the outcome is unchanged, only one extra attempt.
 * Returns `{ retried, firstError? }` for diagnostics.
 */
async function applyWindowChanges(editor, row, cfg, listings) {
  const change = (current) => {
    const freshProvider = current?.providers?.[cfg.providerId]
    if (freshProvider === undefined || !Array.isArray(freshProvider.models)) return current
    const models = freshProvider.models.map((model) => {
      const reported = model && typeof model === 'object' ? listings.get(model.id) : undefined
      return reported === undefined ? model : { ...model, contextWindow: reported }
    })
    return {
      ...current,
      providers: {
        ...current.providers,
        [cfg.providerId]: { ...freshProvider, models },
      },
    }
  }
  try {
    await editor.edit(row.entry, change)
    return { retried: false }
  } catch (firstError) {
    const rows2 = editor.configuration()
    const row2 = rows2.find((candidate) => candidate.entry?.options?.id === cfg.entryId)
    if (row2 === undefined) throw firstError
    await editor.edit(row2.entry, change)
    return { retried: true, firstError: firstError instanceof Error ? firstError.message : String(firstError) }
  }
}

// --- Fork: loaded-model gate pure helpers --------------------------------
// Exported for the unit tests in test/load-gate.test.mjs; the DSH loader only
// consumes `inject` and `apply`, so the extra exports are inert at runtime.

/** Confirmation option labels; the answer check keys off CONFIRM_LABEL. */
export const CONFIRM_LABEL = 'Load and continue'
export const CANCEL_LABEL = 'Cancel'

const GATE_QUESTION_ID = 'omlx-load-gate'

/** POSIX shell identifier grammar for credential reference names. */
const CREDENTIAL_REF_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

/** Whether a raw string can name a credential reference; invalid names are skipped. */
export function isCredentialRefName(name) {
  return typeof name === 'string' && CREDENTIAL_REF_PATTERN.test(name)
}

/**
 * Build request headers for an API key. A missing or empty key yields no
 * Authorization header, preserving the unauthenticated behavior for servers
 * that accept open listings/status calls.
 */
export function buildAuthHeaders(apiKey) {
  if (typeof apiKey !== 'string' || apiKey.length === 0) return {}
  return { Authorization: 'Bearer ' + apiKey }
}

/**
 * Resolve the oMLX API key synchronously: an inline provider key wins,
 * otherwise the environment variable named by apiKeyEnv. Never logged.
 * `env` is injectable for tests; it defaults to the real process environment.
 * Kept as the pure fallback used by resolveApiKeyAsync.
 */
export function resolveApiKey(provider, env) {
  if (provider === undefined || provider === null || typeof provider !== 'object') return undefined
  if (typeof provider.apiKey === 'string' && provider.apiKey.length > 0) return provider.apiKey
  const envName = provider.apiKeyEnv
  if (typeof envName === 'string' && envName.length > 0) {
    const source = env === undefined ? process.env : env
    const value = source === undefined || source === null ? undefined : source[envName]
    if (typeof value === 'string' && value.length > 0) return value
  }
  return undefined
}

/**
 * Resolve the oMLX API key for listing and status calls, consulting DSH's
 * optional credentials service first. An inline provider key wins. Otherwise,
 * when apiKeyEnv is a valid credential reference name (POSIX identifier), ask
 * ctx.get('credentials') to resolve it. The service is read through ctx.get so
 * profiles without it still load the plugin; when the service is absent, has
 * no value, or throws, fall back to the process environment (or the injected
 * `env` in tests). brandString is identity at runtime, so the plain ref name
 * is passed. The key is never logged.
 */
export async function resolveApiKeyAsync(ctx, provider, env) {
  if (provider === undefined || provider === null || typeof provider !== 'object') return undefined
  if (typeof provider.apiKey === 'string' && provider.apiKey.length > 0) return provider.apiKey
  const refName = provider.apiKeyEnv
  if (isCredentialRefName(refName)) {
    let credentials
    try {
      credentials = ctx?.get?.('credentials')
    } catch {
      credentials = undefined
    }
    if (credentials !== undefined && credentials !== null && typeof credentials.resolve === 'function') {
      try {
        const value = (await credentials.resolve(refName))?.value
        if (typeof value === 'string' && value.length > 0) return value
      } catch {
        /* service failure: fall back to the environment below */
      }
    }
  }
  return resolveApiKey(provider, env)
}

/**
 * Pure parse of a GET /v1/models/status body. oMLX reports each model with a
 * boolean `loaded` field (an engine is present) plus optional `model_alias`
 * and `additional_aliases`. Returns name -> { id, loaded } covering ids and
 * aliases, plus the loaded canonical ids. Malformed rows are skipped.
 */
export function parseLoadState(body) {
  const entries = new Map()
  const loadedIds = []
  const rows = Array.isArray(body?.models) ? body.models : []
  for (const row of rows) {
    if (!row || typeof row !== 'object' || typeof row.id !== 'string' || row.id.length === 0) continue
    const loaded = row.loaded === true
    const names = new Set([row.id])
    if (typeof row.model_alias === 'string' && row.model_alias.length > 0) names.add(row.model_alias)
    if (Array.isArray(row.additional_aliases)) {
      for (const alias of row.additional_aliases) {
        if (typeof alias === 'string' && alias.length > 0) names.add(alias)
      }
    }
    for (const name of names) {
      if (!entries.has(name)) entries.set(name, { id: row.id, loaded })
    }
    if (loaded) loadedIds.push(row.id)
  }
  return { entries, loadedIds }
}

/**
 * Pure decision for one step: 'proceed' when the selection is not a usable
 * model id or the model is loaded, { kind: 'gate', residents } when it must
 * load first, 'unknown' when the server does not list the model at all.
 */
export function decideGate(selectedModel, state) {
  if (typeof selectedModel !== 'string' || selectedModel.length === 0) return 'proceed'
  const entry = state.entries.get(selectedModel)
  if (entry === undefined) return 'unknown'
  if (entry.loaded === true) return 'proceed'
  const residents = state.loadedIds.filter((id) => id !== entry.id)
  return { kind: 'gate', residents }
}

/** Pure builder for the confirmation question shown when a model must load. */
export function buildGateQuestion(selectedModel, residents) {
  const detail = Array.isArray(residents) && residents.length > 0
    ? `Resident: ${residents.join(', ')}. Loading ${selectedModel} may evict them from memory, or be refused with 507 if memory is short. Cancel keeps them loaded.`
    : `Loading ${selectedModel} may evict another model from memory, or be refused with 507 if memory is short. Cancel keeps the server as it is.`
  return {
    id: GATE_QUESTION_ID,
    header: 'oMLX model load',
    question: `Model "${selectedModel}" is not loaded on oMLX. Load it and continue?`,
    detail,
    options: [
      { label: CONFIRM_LABEL, description: 'Send the request; oMLX loads the model now.' },
      { label: CANCEL_LABEL, description: 'Stop this step; nothing is loaded or evicted.' },
    ],
  }
}

/** Pure answer check: only an explicit confirm-label selection proceeds. */
export function isConfirmAnswer(answer) {
  const items = Array.isArray(answer?.answers) ? answer.answers : []
  const item = items.find((candidate) => candidate && typeof candidate === 'object' && candidate.id === GATE_QUESTION_ID)
  const selected = Array.isArray(item?.selected) ? item.selected : []
  return selected.includes(CONFIRM_LABEL)
}

export function apply(ctx, config) {
  const cfg = { ...DEFAULTS, ...(config && typeof config === 'object' ? config : {}) }
  /** Concurrent triggers share one in-flight check. */
  let inflight
  let checks = 0
  /** Timestamp of the last completed check; errors back off longer. */
  let lastDone = 0
  let lastErrored = false
  /** Diagnostics are opt-in (debug defaults to false). */
  const debugWrite = cfg.debug === true ? writeDebug : async () => {}
  /** Misconfiguration warnings fire once per key until a check succeeds. */
  const warned = new Set()
  const warnOnce = (key, message) => {
    if (warned.has(key)) return
    warned.add(key)
    log(ctx, 'warn', message)
  }

  void debugWrite({ stage: 'apply', cfg, build: BUILD })

  const shouldSkip = () => Date.now() - lastDone < (lastErrored ? cfg.errorBackoffMs : cfg.skipWindowMs)

  // --- Fork: loaded-model gate -------------------------------------------
  // Freshness/backoff for the gate is tracked separately from the context
  // sync: the sync may skip within its window, but the gate decides every
  // step so a model switch never rides a stale skip window.

  let gateLastDone = 0
  let gateLastErrored = false

  /** One-time warning + onCheckFailure policy; returns the reject or undefined. */
  const gateFallback = (warnKey, message, diag) => {
    warnOnce(warnKey, message)
    void debugWrite({ ...diag, stage: 'gate-fallback', policy: cfg.onCheckFailure })
    return cfg.onCheckFailure === 'block' ? { kind: 'reject' } : undefined
  }

  const runLoadGate = async (payload) => {
    const selectedModel = payload?.modelSelection?.model
    if (typeof selectedModel !== 'string' || selectedModel.length === 0) return undefined
    // While the status endpoint keeps failing, back off instead of adding a
    // timeout stall to every step.
    if (gateLastErrored && Date.now() - gateLastDone < cfg.errorBackoffMs) return undefined
    const diag = { stage: 'gate', build: BUILD, selected: selectedModel }
    let errored = false
    try {
      const editor = ctx.get('configEditor')
      if (editor === undefined) {
        return gateFallback('gate:no-editor', 'configEditor service unavailable - load gate skipped', diag)
      }
      const target = resolveTarget(editor, cfg)
      if (target.reason !== null) {
        return gateFallback(
          `gate:${target.reason}`,
          `load gate cannot resolve the oMLX provider (${target.reason}) - see the context-sync warnings for detail`,
          diag,
        )
      }
      const uq = ctx.get('userQuestions')
      if (uq === undefined) {
        return gateFallback('gate:no-uq', 'userQuestions service unavailable - cannot ask for load confirmation, load gate skipped', diag)
      }
      const { provider, baseURL } = target
      const statusPath = typeof cfg.statusPath === 'string' && cfg.statusPath.length > 0
        ? (cfg.statusPath.startsWith('/') ? cfg.statusPath : '/' + cfg.statusPath)
        : '/models/status'
      const url = String(baseURL).replace(/\/+$/, '') + statusPath
      const apiKey = await resolveApiKeyAsync(ctx, provider)
      diag.auth = apiKey !== undefined ? 'bearer' : 'none'
      const headers = buildAuthHeaders(apiKey)
      let body
      try {
        const response = await fetch(url, { headers, signal: AbortSignal.timeout(cfg.requestTimeoutMs) })
        if (!response.ok) throw new Error('status request failed with HTTP ' + response.status)
        body = await response.json()
      } catch (error) {
        errored = true
        const envName = typeof provider.apiKeyEnv === 'string' && provider.apiKeyEnv.length > 0 ? provider.apiKeyEnv : '(none)'
        return gateFallback(
          'gate:fetch',
          `loaded-state check failed (${error instanceof Error ? error.message : String(error)}) - load gate skipped; check that the server serves ${url} and the API key resolves (provider inline apiKey, DSH credentials service ref for apiKeyEnv "${envName}", or process env "${envName}"); HTTP 401/403 means the key is missing or rejected`,
          diag,
        )
      }
      const state = parseLoadState(body)
      const decision = decideGate(selectedModel, state)
      if (decision === 'proceed') {
        await debugWrite({ ...diag, stage: 'gate-proceed' })
        return undefined
      }
      if (decision === 'unknown') {
        return gateFallback(
          `gate:unknown:${selectedModel}`,
          `oMLX does not list model "${selectedModel}" - load gate skipped; the request surfaces the server's own error`,
          { ...diag, loadedIds: state.loadedIds },
        )
      }
      // decision.kind === 'gate': the selected model must load first.
      const request = {
        questions: [buildGateQuestion(selectedModel, decision.residents)],
        agent: payload.agent,
        signal: payload.signal,
      }
      if (Number.isInteger(cfg.confirmTimeoutMs) && cfg.confirmTimeoutMs > 0) {
        // userQuestions rejects waits above the int32 max with BAD_TIMEOUT.
        request.timeoutMs = Math.min(cfg.confirmTimeoutMs, 2147483647)
      }
      let answer
      try {
        answer = await uq.ask(request)
      } catch (error) {
        const code = error !== null && typeof error === 'object' ? error.code : undefined
        if (code === 'ASK_ABORTED' || code === 'ASK_TIMED_OUT') {
          // The user stopped the wait (stop button, disconnect) or the
          // confirmation window expired: the step must not proceed - nothing
          // loads without an explicit confirm. This is the cancel path, not a
          // failure, so it does not arm the error backoff.
          const timedOut = code === 'ASK_TIMED_OUT'
          log(ctx, 'info', `load gate: confirmation ${timedOut ? 'timed out' : 'aborted'} for "${selectedModel}" - step rejected`)
          await debugWrite({ ...diag, stage: timedOut ? 'gate-timeout' : 'gate-aborted', residents: decision.residents })
          return { kind: 'reject' }
        }
        // DELEGATED_CALLER / CALLER_NOT_LIVE / NO_PROVIDER mean "cannot ask
        // here" (subagent step, dead agent, profile without an answerer) -
        // they are not server failures, so they must not arm the backoff
        // window that would silently skip the gate on later root-agent steps.
        const cantAsk = code === 'DELEGATED_CALLER' || code === 'CALLER_NOT_LIVE' || code === 'NO_PROVIDER'
        errored = !cantAsk
        return gateFallback(
          'gate:ask',
          `load confirmation failed (${code ?? (error instanceof Error ? error.message : String(error))}) - load gate skipped`,
          { ...diag, residents: decision.residents },
        )
      }
      if (isConfirmAnswer(answer)) {
        log(ctx, 'info', `load gate: user confirmed loading "${selectedModel}"`)
        await debugWrite({ ...diag, stage: 'gate-confirm', residents: decision.residents })
        return undefined
      }
      log(ctx, 'info', `load gate: user declined to load "${selectedModel}" (resident: ${decision.residents.join(', ') || 'none'}) - step rejected`)
      await debugWrite({ ...diag, stage: 'gate-decline', residents: decision.residents })
      return { kind: 'reject' }
    } catch (error) {
      // Containment: an unexpected gate error never breaks the step under the
      // default 'proceed' policy.
      errored = true
      return gateFallback('gate:error', `load gate error (${error instanceof Error ? error.message : String(error)}) - load gate skipped`, diag)
    } finally {
      gateLastDone = Date.now()
      gateLastErrored = errored
    }
  }

  const runSync = async (trigger) => {
    checks += 1
    const diag = { stage: 'check', check: checks, build: BUILD, trigger, cfg }
    let errored = false
    try {
      const editor = ctx.get('configEditor')
      if (editor === undefined) {
        await debugWrite({ ...diag, stage: 'no-editor' })
        return
      }
      const target = resolveTarget(editor, cfg)
      if (target.reason === 'no-row') {
        await debugWrite({ ...diag, stage: 'no-row', rowIds: target.rowIds })
        warnOnce('no-row', `profile row "${cfg.entryId}" not found — check the entryId config (available rows: ${target.rowIds.slice(0, 8).join(', ') || 'none'})`)
        return
      }
      if (target.reason === 'no-provider') {
        await debugWrite({ ...diag, stage: 'no-provider', overrideKeys: target.overrideKeys })
        warnOnce('no-provider', `row "${cfg.entryId}" has no providers["${cfg.providerId}"].models — check the providerId/entryId config`)
        return
      }
      if (target.reason === 'no-baseurl') {
        await debugWrite({ ...diag, stage: 'no-baseurl' })
        warnOnce('no-baseurl', `provider "${cfg.providerId}" has no baseURL — cannot fetch the model listing`)
        return
      }
      const { row, provider, baseURL } = target
      diag.diskModels = provider.models.map((model) => ({ id: model?.id, contextWindow: model?.contextWindow }))
      diag.baseURL = baseURL
      const apiKey = await resolveApiKeyAsync(ctx, provider)
      diag.auth = apiKey !== undefined ? 'bearer' : 'none'
      const listings = await fetchListings(baseURL, cfg.requestTimeoutMs, cfg.minContextWindow, cfg.maxContextWindow, warnOnce, buildAuthHeaders(apiKey))
      diag.listings = Object.fromEntries(listings)
      const changes = computeChanges(provider.models, listings)
      diag.changes = changes
      if (changes.length === 0) {
        warned.clear()
        await debugWrite({ ...diag, stage: 'in-sync' })
        return
      }
      const applied = await applyWindowChanges(editor, row, cfg, listings)
      if (applied.retried) diag.retry = applied.firstError
      diag.stage = 'edited'
      warned.clear()
      await debugWrite(diag)
      log(ctx, 'info', `updated context window(s): ${formatChanges(changes)}`)
    } catch (error) {
      errored = true
      diag.stage = 'error'
      diag.error = error instanceof Error ? `${error.message}\n${(error.stack ?? '').slice(0, 600)}` : String(error)
      await debugWrite(diag)
      log(ctx, 'warn', `sync failed: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      lastDone = Date.now()
      lastErrored = errored
    }
  }

  const syncOnce = (trigger) => {
    if (inflight !== undefined) return inflight
    inflight = runSync(trigger).finally(() => { inflight = undefined })
    return inflight
  }

  // Same-request fix: agent steps check before their call is prepared, so the
  // step following an oMLX change already resolves the corrected window.
  // The check never breaks the step: errors are contained inside runSync.
  // Fork: the load gate runs after the sync and may reject the step when the
  // selected model is not loaded and the user declines (or never answers).
  ctx.on('agent/pre-step', async (payload, next) => {
    const isOmlx = payload?.modelSelection?.provider === cfg.providerId
    if (isOmlx && !shouldSkip()) {
      try {
        await syncOnce('pre-step')
      } catch {
        /* never break the step because of a sync problem */
      }
    }
    if (isOmlx && cfg.loadGate === true) {
      const decision = await runLoadGate(payload)
      if (decision !== undefined) return decision
    }
    return next()
  })

  // Catch-all for oMLX calls outside agent steps (e.g. compaction). Skips
  // when a check just completed (the pre-step trigger already covered it).
  ctx.on('llm/stream', (options, next) => {
    if (options?.provider !== cfg.providerId || shouldSkip()) return next()
    return (async function* () {
      try {
        await syncOnce('stream')
      } catch {
        /* never break the stream because of a sync problem */
      }
      yield* next()
    })()
  }, { global: true })
}
