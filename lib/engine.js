// DSH wiring for the step-budget plugin. Kept dependency-injectable so tests
// can exercise the event flow without loading a real DSH runtime.

import { blocksToolsAt, blockedToolReason, classifyStep, noticeText } from './budget.js'

export const NOTICE_SOURCE = 'step-budget'

/**
 * Install the per-turn budget on a Host context.
 *
 * @param ctx - plugin context. `ctx.on` and `ctx.tools.guard` own their
 *   registrations, so unloading the plugin removes both.
 * @param config - normalized config from normalizeConfig().
 * @param createUserMessage - the DSH message factory.
 */
export function installStepBudget(ctx, config, createUserMessage) {
  // One state per live Agent. A turn's pre-step payload carries its 1-based
  // step number, so the budget itself is derived; the state only carries the
  // "tools are blocked for this turn" flag read synchronously by the guard.
  const states = new WeakMap()

  function notice(kind, step) {
    const text = noticeText(kind, config)
    if (text === null) return undefined
    const summary = kind === 'start'
      ? `Step budget: ${config.maxSteps} steps per turn`
      : kind === 'warn'
        ? `Step budget: ${step}/${config.maxSteps}`
        : kind === 'final'
          ? `Step budget exhausted: ${step}/${config.maxSteps}`
          : 'Step budget wrap-up'
    return createUserMessage({
      content: [{ type: 'text', text }],
      source: {
        kind: NOTICE_SOURCE,
        form: 'notice',
        summary,
      },
    })
  }

  ctx.on('agent/pre-step', async (payload, next) => {
    const { agent, turn, step, signal } = payload
    if (signal !== undefined && signal.aborted) return next()
    if (!Number.isInteger(step) || step < 1) return next()

    let state = states.get(agent)
    if (state === undefined || state.turn !== turn) {
      // The plugin was activated in the middle of this turn: never retroactively
      // charge steps that happened before we could observe them. The next turn
      // starts from step 1 and is budgeted normally.
      if (step !== 1) {
        states.set(agent, { turn, exempt: true, blockTools: false })
        return next()
      }
      state = { turn, exempt: false, blockTools: false }
      states.set(agent, state)
    }
    if (state.exempt) return next()

    const kind = classifyStep(config, step)
    if (kind === 'exhausted') return { kind: 'reject' }

    state.blockTools = blocksToolsAt(config, step)
    const decision = await next()
    if (decision.kind !== 'enter') return decision
    const additions = [
      ...(step === 1 && config.announceStart ? [notice('start', step)] : []),
      ...(kind !== 'normal' ? [notice(kind, step)] : []),
    ].filter((message) => message !== undefined)
    if (additions.length === 0) return decision
    return { ...decision, messages: [...decision.messages, ...additions] }
  }, { prepend: true })

  ctx.tools.guard((exec) => {
    if (exec.agent === undefined) return undefined
    const state = states.get(exec.agent)
    if (state === undefined || state.exempt || !state.blockTools) return undefined
    return blockedToolReason(config)
  })
}
