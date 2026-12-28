/**
 * Unit tests for credential resolution and authenticated listing/status
 * requests. Run: node --test test/*.test.mjs
 * No real DSH runtime, no network, and no real local credentials: services,
 * fetch, and environment variables are mocked or unique test names.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  apply,
  resolveApiKey,
  resolveApiKeyAsync,
  isCredentialRefName,
  buildAuthHeaders,
  fetchListings,
} from '../index.js'

const REF = 'OMLX_API_KEY'

function ctxWithCredentials(credentials) {
  return {
    get(name) {
      return name === 'credentials' ? credentials : undefined
    },
  }
}

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return body
    },
  }
}

function makeEditor(apiKeyEnv) {
  return {
    configuration() {
      return [
        {
          entry: { options: { id: 'llm-pi-ai' } },
          override: {
            providers: {
              omlx: {
                apiKeyEnv,
                baseURL: 'http://omlx.test/v1',
                models: [{ id: 'model-a', contextWindow: 2048 }],
              },
            },
          },
        },
      ]
    },
  }
}

test('resolveApiKeyAsync: inline key wins over credentials and env', async () => {
  let resolved = false
  const ctx = ctxWithCredentials({
    async resolve() {
      resolved = true
      return { value: 'from-creds' }
    },
  })
  assert.equal(await resolveApiKeyAsync(ctx, { apiKey: 'inline', apiKeyEnv: REF }, { [REF]: 'from-env' }), 'inline')
  assert.equal(resolved, false)
  assert.equal(await resolveApiKeyAsync(ctxWithCredentials(undefined), { apiKey: 'inline' }, { [REF]: 'from-env' }), 'inline')
  // The pure fallback helper is unchanged.
  assert.equal(resolveApiKey({ apiKey: 'inline', apiKeyEnv: REF }, { [REF]: 'from-env' }), 'inline')
})

test('resolveApiKeyAsync: credentials service resolve returns the key', async () => {
  const seen = []
  const ctx = ctxWithCredentials({
    async resolve(ref) {
      seen.push(ref)
      return { value: 'from-creds', source: 'store' }
    },
  })
  assert.equal(await resolveApiKeyAsync(ctx, { apiKeyEnv: REF }, { [REF]: 'from-env' }), 'from-creds')
  assert.deepEqual(seen, [REF])
})

test('resolveApiKeyAsync: absent credentials service falls back to env', async () => {
  assert.equal(await resolveApiKeyAsync(ctxWithCredentials(undefined), { apiKeyEnv: REF }, { [REF]: 'from-env' }), 'from-env')
  assert.equal(await resolveApiKeyAsync({ get() { return undefined } }, { apiKeyEnv: REF }, { [REF]: 'from-env' }), 'from-env')
  assert.equal(await resolveApiKeyAsync(undefined, { apiKeyEnv: REF }, { [REF]: 'from-env' }), 'from-env')
  assert.equal(await resolveApiKeyAsync(ctxWithCredentials(undefined), { apiKeyEnv: REF }, {}), undefined)
})

test('resolveApiKeyAsync: invalid ref name is skipped, env fallback still works', async () => {
  let called = false
  const ctx = ctxWithCredentials({
    async resolve() {
      called = true
      return { value: 'from-creds' }
    },
  })
  assert.equal(await resolveApiKeyAsync(ctx, { apiKeyEnv: 'bad-ref' }, { 'bad-ref': 'from-env' }), 'from-env')
  assert.equal(called, false)
  assert.equal(await resolveApiKeyAsync(ctx, { apiKeyEnv: '1BAD' }, {}), undefined)
  assert.equal(called, false)
  assert.equal(isCredentialRefName('OMLX_API_KEY'), true)
  assert.equal(isCredentialRefName('bad-ref'), false)
  assert.equal(isCredentialRefName(''), false)
  assert.equal(isCredentialRefName(undefined), false)
})

test('resolveApiKeyAsync: credentials.resolve throw or empty result falls back to env', async () => {
  const throwing = ctxWithCredentials({
    async resolve() {
      throw new Error('store down')
    },
  })
  assert.equal(await resolveApiKeyAsync(throwing, { apiKeyEnv: REF }, { [REF]: 'from-env' }), 'from-env')
  assert.equal(await resolveApiKeyAsync(throwing, { apiKeyEnv: REF }, {}), undefined)
  assert.equal(await resolveApiKeyAsync(ctxWithCredentials({ async resolve() { return undefined } }), { apiKeyEnv: REF }, { [REF]: 'from-env' }), 'from-env')
  assert.equal(await resolveApiKeyAsync(ctxWithCredentials({ async resolve() { return { value: '' } } }), { apiKeyEnv: REF }, { [REF]: 'from-env' }), 'from-env')
  assert.equal(await resolveApiKeyAsync(ctxWithCredentials({}), { apiKeyEnv: REF }, { [REF]: 'from-env' }), 'from-env')
  const badGet = {
    get() {
      throw new Error('service lookup failed')
    },
  }
  assert.equal(await resolveApiKeyAsync(badGet, { apiKeyEnv: REF }, { [REF]: 'from-env' }), 'from-env')
})

test('buildAuthHeaders: Bearer header only when a key is present', () => {
  assert.deepEqual(buildAuthHeaders('secret'), { Authorization: 'Bearer secret' })
  assert.deepEqual(buildAuthHeaders(''), {})
  assert.deepEqual(buildAuthHeaders(undefined), {})
  assert.deepEqual(buildAuthHeaders(null), {})
})

test('fetchListings: sends Authorization only when auth headers are supplied', async () => {
  const calls = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    calls.push({ url, headers: init.headers })
    return jsonResponse({
      data: [
        { id: 'model-a', max_model_len: 2048 },
        { id: 'bad', max_model_len: 1 },
      ],
    })
  }
  try {
    const warnings = []
    const withKey = await fetchListings('http://omlx.test/v1/', 1000, 1024, 8000000, (key) => warnings.push(key), buildAuthHeaders('test-key'))
    assert.deepEqual(Object.fromEntries(withKey), { 'model-a': 2048 })
    assert.equal(calls[0].url, 'http://omlx.test/v1/models')
    assert.equal(calls[0].headers.Authorization, 'Bearer test-key')
    assert.deepEqual(warnings, ['guard:bad'])
    await fetchListings('http://omlx.test/v1', 1000, 1024, 8000000, () => {}, {})
    assert.deepEqual(calls[1].headers, {})
    await fetchListings('http://omlx.test/v1', 1000, 1024, 8000000, () => {})
    assert.deepEqual(calls[2].headers, {})
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('apply: listing and status requests carry the key resolved from credentials', async () => {
  const calls = []
  const warnings = []
  const handlers = {}
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    calls.push({ url, headers: init.headers })
    if (url.endsWith('/models')) return jsonResponse({ data: [{ id: 'model-a', max_model_len: 2048 }] })
    return jsonResponse({ models: [{ id: 'model-a', loaded: true }] })
  }
  try {
    const ctx = {
      get(name) {
        if (name === 'credentials') {
          return {
            async resolve(ref) {
              assert.equal(ref, 'OMLX_TEST_REF')
              return { value: 'cred-key', source: 'store' }
            },
          }
        }
        if (name === 'configEditor') return makeEditor('OMLX_TEST_REF')
        if (name === 'userQuestions') return { async ask() { throw new Error('unexpected question') } }
        return undefined
      },
      on(event, handler) {
        handlers[event] = handler
      },
      logger: { info() {}, warn(message) { warnings.push(message) }, debug() {} },
    }
    apply(ctx, { loadGate: true })
    const result = await handlers['agent/pre-step'](
      { modelSelection: { provider: 'omlx', model: 'model-a' } },
      () => 'continued',
    )
    assert.equal(result, 'continued')
    assert.deepEqual(calls.map((call) => call.url), ['http://omlx.test/v1/models', 'http://omlx.test/v1/models/status'])
    for (const call of calls) assert.equal(call.headers.Authorization, 'Bearer cred-key')
    assert.deepEqual(warnings, [])
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('apply: credentials service returning undefined falls back to process env', async () => {
  const ref = 'OMLX_TEST_ENV_REF'
  const previous = process.env[ref]
  process.env[ref] = 'env-key'
  const calls = []
  const handlers = {}
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    calls.push({ url, headers: init.headers })
    if (url.endsWith('/models')) return jsonResponse({ data: [{ id: 'model-a', max_model_len: 2048 }] })
    return jsonResponse({ models: [{ id: 'model-a', loaded: true }] })
  }
  try {
    const ctx = {
      get(name) {
        if (name === 'credentials') return { async resolve() { return undefined } }
        if (name === 'configEditor') return makeEditor(ref)
        if (name === 'userQuestions') return { async ask() { throw new Error('unexpected question') } }
        return undefined
      },
      on(event, handler) {
        handlers[event] = handler
      },
      logger: { info() {}, warn() {}, debug() {} },
    }
    apply(ctx, { loadGate: true })
    const result = await handlers['agent/pre-step'](
      { modelSelection: { provider: 'omlx', model: 'model-a' } },
      () => 'continued',
    )
    assert.equal(result, 'continued')
    assert.equal(calls.length, 2)
    for (const call of calls) assert.equal(call.headers.Authorization, 'Bearer env-key')
  } finally {
    globalThis.fetch = originalFetch
    if (previous === undefined) delete process.env[ref]
    else process.env[ref] = previous
  }
})

test('apply: unresolved key sends no Authorization and warns with apiKeyEnv on 401', async () => {
  const ref = 'OMLX_TEST_ABSENT_KEY_REF'
  const previous = process.env[ref]
  delete process.env[ref]
  const calls = []
  const warnings = []
  const handlers = {}
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    calls.push({ url, headers: init.headers })
    if (url.endsWith('/models')) return jsonResponse({ data: [{ id: 'model-a', max_model_len: 2048 }] })
    return jsonResponse({}, 401)
  }
  try {
    const ctx = {
      get(name) {
        if (name === 'configEditor') return makeEditor(ref)
        if (name === 'userQuestions') return { async ask() { throw new Error('unexpected question') } }
        return undefined
      },
      on(event, handler) {
        handlers[event] = handler
      },
      logger: { info() {}, warn(message) { warnings.push(message) }, debug() {} },
    }
    apply(ctx, { loadGate: true })
    const result = await handlers['agent/pre-step'](
      { modelSelection: { provider: 'omlx', model: 'model-a' } },
      () => 'continued',
    )
    assert.equal(result, 'continued')
    assert.equal(calls.length, 2)
    for (const call of calls) assert.equal(call.headers.Authorization, undefined)
    const gateWarning = warnings.find((line) => line.includes('loaded-state check failed'))
    assert.ok(gateWarning)
    assert.match(gateWarning, /HTTP 401/)
    assert.match(gateWarning, new RegExp(ref))
    assert.match(gateWarning, /credentials service/)
    assert.match(gateWarning, /apiKeyEnv/)
  } finally {
    globalThis.fetch = originalFetch
    if (previous === undefined) delete process.env[ref]
    else process.env[ref] = previous
  }
})
