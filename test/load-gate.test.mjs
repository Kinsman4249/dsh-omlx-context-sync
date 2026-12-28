/**
 * Unit tests for the loaded-model gate pure helpers. Run: node --test test/
 * No DSH runtime, no network: only the exported pure functions are exercised.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CONFIRM_LABEL,
  CANCEL_LABEL,
  resolveApiKey,
  parseLoadState,
  decideGate,
  buildGateQuestion,
  isConfirmAnswer,
} from '../index.js'

test('parseLoadState maps ids, aliases, and loaded flags', () => {
  const state = parseLoadState({
    models: [
      { id: 'model-a', loaded: true },
      { id: 'model-b', loaded: false, model_alias: 'b-alias', additional_aliases: ['b2'] },
      { id: 'model-c' }, // missing loaded -> not loaded
      null, // malformed -> skipped
      { loaded: true }, // no id -> skipped
    ],
  })
  assert.equal(state.entries.get('model-a').loaded, true)
  assert.equal(state.entries.get('model-b').loaded, false)
  assert.equal(state.entries.get('b-alias').id, 'model-b')
  assert.equal(state.entries.get('b2').id, 'model-b')
  assert.equal(state.entries.get('model-c').loaded, false)
  assert.equal(state.entries.has('model-c-loaded'), false)
  assert.deepEqual(state.loadedIds, ['model-a'])
})

test('parseLoadState tolerates non-array bodies', () => {
  const empty = parseLoadState(undefined)
  assert.equal(empty.entries.size, 0)
  assert.deepEqual(empty.loadedIds, [])
  assert.equal(parseLoadState({ models: 'nope' }).loadedIds.length, 0)
  assert.equal(parseLoadState({}).loadedIds.length, 0)
})

test('decideGate: loaded proceeds, unloaded gates with residents, unknown flags', () => {
  const state = parseLoadState({
    models: [
      { id: 'resident', loaded: true },
      { id: 'wanted', loaded: false },
    ],
  })
  assert.equal(decideGate('resident', state), 'proceed')
  const decision = decideGate('wanted', state)
  assert.equal(decision.kind, 'gate')
  assert.deepEqual(decision.residents, ['resident'])
  assert.equal(decideGate('not-listed', state), 'unknown')
  assert.equal(decideGate('', state), 'proceed') // unidentified -> proceed
  assert.equal(decideGate(undefined, state), 'proceed')
})

test('decideGate excludes the selected model from residents', () => {
  const state = parseLoadState({
    models: [
      { id: 'wanted', loaded: false },
      { id: 'other', loaded: true },
    ],
  })
  assert.deepEqual(decideGate('wanted', state).residents, ['other'])
})

test('resolveApiKey prefers inline key, then named env var', () => {
  assert.equal(resolveApiKey({ apiKey: 'inline' }, {}), 'inline')
  assert.equal(resolveApiKey({ apiKey: '', apiKeyEnv: 'X' }, { X: 'from-env' }), 'from-env')
  assert.equal(resolveApiKey({ apiKeyEnv: 'X' }, {}), undefined)
  assert.equal(resolveApiKey({}, { X: 'from-env' }), undefined)
  assert.equal(resolveApiKey(undefined), undefined)
  assert.equal(resolveApiKey({ apiKey: 'inline', apiKeyEnv: 'X' }, { X: 'env' }), 'inline')
})

test('buildGateQuestion names residents and offers both labels', () => {
  const withResidents = buildGateQuestion('wanted', ['resident'])
  assert.equal(withResidents.id, 'omlx-load-gate')
  assert.match(withResidents.detail, /Resident: resident\./)
  assert.match(withResidents.detail, /507/)
  assert.equal(withResidents.options.length, 2)
  assert.equal(withResidents.options[0].label, CONFIRM_LABEL)
  assert.equal(withResidents.options[1].label, CANCEL_LABEL)
  const without = buildGateQuestion('wanted', [])
  assert.match(without.detail, /another model/)
})

test('isConfirmAnswer accepts only the explicit confirm label', () => {
  const make = (selected, custom) => ({ answers: [{ id: 'omlx-load-gate', selected, custom }] })
  assert.equal(isConfirmAnswer(make([CONFIRM_LABEL])), true)
  assert.equal(isConfirmAnswer(make([CONFIRM_LABEL], 'typed text')), true) // label wins
  assert.equal(isConfirmAnswer(make([CANCEL_LABEL])), false)
  assert.equal(isConfirmAnswer(make([])), false)
  assert.equal(isConfirmAnswer(make(undefined)), false)
  assert.equal(isConfirmAnswer(undefined), false)
  assert.equal(isConfirmAnswer({ answers: [{ id: 'other', selected: [CONFIRM_LABEL] }] }), false)
})