import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULTS,
  blocksToolsAt,
  blockedToolReason,
  classifyStep,
  normalizeConfig,
  noticeText,
  warnStepFor,
} from '../lib/budget.js'
import { NOTICE_SOURCE, installStepBudget } from '../lib/engine.js'

const SIGNAL = new AbortController().signal

function harness(rawConfig = {}) {
  const config = normalizeConfig(rawConfig)
  let listener
  let guard
  const ctx = {
    on(name, fn) {
      assert.equal(name, 'agent/pre-step')
      listener = fn
    },
    tools: {
      guard(fn) {
        guard = fn
      },
    },
  }
  let nextId = 0
  installStepBudget(ctx, config, (input) => ({ id: `notice-${++nextId}`, role: 'user', ...input }))
  assert.equal(typeof listener, 'function')
  assert.equal(typeof guard, 'function')

  return {
    config,
    guard,
    async preStep(step, agent = { id: 'agent-a' }, turn = 1, signal = SIGNAL) {
      let delegated = false
      const result = await listener(
        { agent, turn, step, signal },
        async () => {
          delegated = true
          return { kind: 'enter', messages: [], custom: 'preserved' }
        },
      )
      return { result, delegated }
    },
    noticeTexts(result) {
      if (result.kind !== 'enter') return []
      return result.messages
        .filter((message) => message.source?.kind === NOTICE_SOURCE)
        .map((message) => message.content[0].text)
    },
  }
}

test('defaults are the documented values', () => {
  assert.deepEqual(normalizeConfig(), DEFAULTS)
  assert.equal(DEFAULTS.maxSteps, 30)
  assert.equal(DEFAULTS.warnRatio, 0.75)
  assert.equal(DEFAULTS.graceSteps, 1)
  assert.equal(DEFAULTS.announceStart, true)
})

test('invalid config fails loud', () => {
  for (const raw of [
    { enabled: 'yes' },
    { maxSteps: 0 },
    { maxSteps: 1.5 },
    { maxSteps: 1001 },
    { warnRatio: -0.1 },
    { warnRatio: 1.1 },
    { graceSteps: 1.5 },
    { graceSteps: -1 },
    { announceStart: 'yes' },
  ]) {
    assert.throws(() => normalizeConfig(raw), /dsh-step-budget config:/)
  }
})

test('step classes: warning, final, one grace step, then exhausted', () => {
  const config = normalizeConfig()
  assert.equal(warnStepFor(config), 23)
  assert.equal(classifyStep(config, 1), 'normal')
  assert.equal(classifyStep(config, 22), 'normal')
  assert.equal(classifyStep(config, 23), 'warn')
  assert.equal(classifyStep(config, 24), 'normal')
  assert.equal(classifyStep(config, 29), 'normal')
  assert.equal(classifyStep(config, 30), 'final')
  assert.equal(classifyStep(config, 31), 'grace')
  assert.equal(classifyStep(config, 32), 'exhausted')
  assert.equal(blocksToolsAt(config, 29), false)
  assert.equal(blocksToolsAt(config, 30), true)
  assert.equal(blocksToolsAt(config, 31), true)
})

test('warnRatio 0 and ratio 1 both disable the warning', () => {
  assert.equal(warnStepFor(normalizeConfig({ warnRatio: 0 })), null)
  assert.equal(warnStepFor(normalizeConfig({ warnRatio: 1 })), null)
  assert.equal(classifyStep(normalizeConfig({ warnRatio: 0 }), 23), 'normal')
})

test('graceSteps 0 has no wrap-up model step', () => {
  const config = normalizeConfig({ graceSteps: 0 })
  assert.equal(classifyStep(config, 30), 'final')
  assert.equal(classifyStep(config, 31), 'exhausted')
})

test('notice text is only produced for the budget kinds', () => {
  const config = normalizeConfig()
  assert.equal(noticeText('normal', config), null)
  assert.match(noticeText('start', config), /This user turn has a budget of 30 model steps/)
  assert.match(noticeText('warn', config), /step 23 of 30/)
  assert.match(noticeText('final', config), /Do not call any tool/)
  assert.match(noticeText('grace', config), /Tools remain blocked/)
  assert.match(blockedToolReason(config), /^STEP_BUDGET_EXHAUSTED:/)
  assert.match(blockedToolReason(config), /All tool calls are blocked/)
})

test('engine: warning at 23, tools blocked at 30, grace at 31, reject at 32, fresh turn resets', async () => {
  const h = harness()
  const agent = { id: 'agent-a' }

  for (let step = 1; step <= 29; step++) {
    const { result, delegated } = await h.preStep(step, agent)
    assert.equal(delegated, true)
    assert.equal(result.kind, 'enter')
    assert.equal(h.guard({ agent }), undefined, `step ${step} should not block tools`)
    if (step === 1) {
      assert.match(h.noticeTexts(result)[0], /This user turn has a budget of 30 model steps/)
    } else if (step === 23) {
      assert.match(h.noticeTexts(result)[0], /^\[step-budget\] Step budget notice/)
    } else {
      assert.equal(h.noticeTexts(result).length, 0)
    }
  }

  const final = await h.preStep(30, agent)
  assert.equal(final.result.kind, 'enter')
  assert.match(h.noticeTexts(final.result)[0], /step budget for this user turn is now exhausted/)
  assert.equal(final.result.custom, 'preserved')
  assert.match(h.guard({ agent }), /^STEP_BUDGET_EXHAUSTED:/)

  const grace = await h.preStep(31, agent)
  assert.equal(grace.result.kind, 'enter')
  assert.match(h.noticeTexts(grace.result)[0], /previous tool call was blocked/)
  assert.match(h.guard({ agent }), /^STEP_BUDGET_EXHAUSTED:/)

  const exhausted = await h.preStep(32, agent)
  assert.deepEqual(exhausted.result, { kind: 'reject' })
  assert.equal(exhausted.delegated, false)

  const fresh = await h.preStep(1, agent, 2)
  assert.equal(fresh.result.kind, 'enter')
  assert.equal(fresh.delegated, true)
  assert.match(h.noticeTexts(fresh.result)[0], /This user turn has a budget of 30 model steps/)
  assert.equal(h.guard({ agent }), undefined)
})

test('engine: announceStart false suppresses only the opening notice', async () => {
  const h = harness({ announceStart: false })
  const agent = { id: 'agent-a' }
  const first = await h.preStep(1, agent)
  assert.equal(first.result.kind, 'enter')
  assert.equal(first.result.messages.length, 0)
  const warning = await h.preStep(23, agent)
  assert.match(h.noticeTexts(warning.result)[0], /Step budget notice/)
})

test('engine: activating mid-turn exempts that turn only', async () => {
  const h = harness()
  const agent = { id: 'agent-a' }
  const midTurn = await h.preStep(12, agent, 1)
  assert.equal(midTurn.result.kind, 'enter')
  assert.equal(h.noticeTexts(midTurn.result).length, 0)
  assert.equal(h.guard({ agent }), undefined)

  const stillExempt = await h.preStep(30, agent, 1)
  assert.equal(stillExempt.result.kind, 'enter')
  assert.equal(h.noticeTexts(stillExempt.result).length, 0)
  assert.equal(h.guard({ agent }), undefined)

  const fresh = await h.preStep(1, agent, 2)
  assert.equal(fresh.result.kind, 'enter')
  assert.equal(h.guard({ agent }), undefined)
  const final = await h.preStep(30, agent, 2)
  assert.match(h.noticeTexts(final.result)[0], /exhausted/)
  assert.match(h.guard({ agent }), /^STEP_BUDGET_EXHAUSTED:/)
})

test('engine: agents do not share state and the guard only checks its own agent', async () => {
  const h = harness()
  const a = { id: 'a' }
  const b = { id: 'b' }
  await h.preStep(1, a)
  await h.preStep(30, a)
  assert.match(h.guard({ agent: a }), /^STEP_BUDGET_EXHAUSTED:/)
  assert.equal(h.guard({ agent: b }), undefined)
  assert.equal(h.guard({}), undefined)
})

test('engine: abort signal and downstream rejection are respected', async () => {
  const h = harness()
  const agent = { id: 'agent-a' }
  const aborted = new AbortController()
  aborted.abort()
  const skipped = await h.preStep(30, agent, 1, aborted.signal)
  assert.equal(skipped.delegated, true)
  assert.equal(h.guard({ agent }), undefined)

  // At an unexhausted step the listener returns exactly the downstream decision.
  const h2 = harness()
  let downstream = { kind: 'reject' }
  const ctxResult = await (async () => {
    let listener
    const ctx = { on(_n, f) { listener = f }, tools: { guard() {} } }
    installStepBudget(ctx, h2.config, (input) => ({ id: 'x', role: 'user', ...input }))
    return listener({ agent, turn: 1, step: 5, signal: SIGNAL }, async () => downstream)
  })()
  assert.deepEqual(ctxResult, downstream)
})
