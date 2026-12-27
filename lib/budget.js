// Pure per-turn step-budget policy. No DSH or Cordis imports, so the policy
// can be tested without booting a profile.

export const DEFAULTS = Object.freeze({
  enabled: true,
  maxSteps: 30,
  warnRatio: 0.75,
  graceSteps: 1,
  announceStart: true,
})

function configError(message) {
  return new Error(`dsh-step-budget config: ${message}`)
}

/** Validate a raw plugin config and apply defaults. Invalid values fail loud. */
export function normalizeConfig(raw = {}) {
  if (raw === null || raw === undefined) raw = {}
  if (typeof raw !== 'object' || Array.isArray(raw)) throw configError('expected an object')
  const value = (key) => raw[key] === undefined ? DEFAULTS[key] : raw[key]

  const enabled = value('enabled')
  if (typeof enabled !== 'boolean') throw configError('enabled must be a boolean')

  const maxSteps = value('maxSteps')
  if (!Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 1000) {
    throw configError('maxSteps must be an integer between 1 and 1000')
  }

  const warnRatio = value('warnRatio')
  if (typeof warnRatio !== 'number' || !Number.isFinite(warnRatio) || warnRatio < 0 || warnRatio > 1) {
    throw configError('warnRatio must be a number between 0 and 1 (0 disables the warning)')
  }

  const graceSteps = value('graceSteps')
  if (!Number.isInteger(graceSteps) || graceSteps < 0 || graceSteps > 20) {
    throw configError('graceSteps must be an integer between 0 and 20')
  }

  const announceStart = value('announceStart')
  if (typeof announceStart !== 'boolean') throw configError('announceStart must be a boolean')

  return Object.freeze({ enabled, maxSteps, warnRatio, graceSteps, announceStart })
}

/**
 * The one pre-final step that carries the warning, or null when the ratio
 * disables it or lands on the final step itself.
 */
export function warnStepFor(config) {
  if (config.warnRatio === 0) return null
  const step = Math.ceil(config.maxSteps * config.warnRatio)
  return step >= 1 && step < config.maxSteps ? step : null
}

/**
 * Classify the step number the loop is about to start.
 * @returns {'normal' | 'warn' | 'final' | 'grace' | 'exhausted'}
 */
export function classifyStep(config, step) {
  if (!Number.isInteger(step) || step < 1) throw new Error(`dsh-step-budget: invalid step ${step}`)
  if (step > config.maxSteps + config.graceSteps) return 'exhausted'
  if (step > config.maxSteps) return 'grace'
  if (step === config.maxSteps) return 'final'
  if (step === warnStepFor(config)) return 'warn'
  return 'normal'
}

/** Whether calls made during this step are blocked by the budget. */
export function blocksToolsAt(config, step) {
  return step >= config.maxSteps
}

/** Model-visible notices. Only the warning/final/grace steps add one. */
export function noticeText(kind, config) {
  switch (kind) {
    case 'start':
      return '[step-budget] This user turn has a budget of '
        + `${config.maxSteps} model steps. Plan within it: batch independent work into fewer steps, `
        + 'stop opening new branches once you have enough evidence, and leave room for a closing summary. '
        + 'Near the limit the system will warn you; at the limit all tool calls are blocked and only a '
        + 'closing answer is allowed. A new user message starts a fresh budget.'
    case 'warn':
      return '[step-budget] Step budget notice: this is step '
        + `${warnStepFor(config)} of ${config.maxSteps} for this user turn. `
        + 'Start closing out now: stop opening new investigation branches, consolidate what you already have, '
        + 'and prepare a concise final answer. Put unfinished work in the closing summary (what is confirmed, '
        + 'what remains uncertain, the next step) rather than pursuing it further.'
    case 'final':
      return '[step-budget] The step budget for this user turn is now exhausted '
        + `(${config.maxSteps}/${config.maxSteps} steps). All tool calls are blocked by the step-budget guard. `
        + 'Do not call any tool. Reply now in plain text with a concise closing summary: '
        + 'confirmed conclusions, unresolved items, and the recommended next step. '
        + 'The user can send a new message to grant a fresh turn budget.'
    case 'grace':
      return '[step-budget] The previous tool call was blocked because this turn has used its '
        + `${config.maxSteps} step budget. Tools remain blocked for this wrap-up step. `
        + 'Do not call any tool. Reply now with the best concise closing summary you can give '
        + 'from the evidence already gathered: confirmed conclusions, unresolved items, and the next step. '
        + 'A new user message starts a fresh budget.'
    default:
      return null
  }
}

export function blockedToolReason(config) {
  return `STEP_BUDGET_EXHAUSTED: this user turn has used all ${config.maxSteps} model steps. `
    + 'All tool calls are blocked. Do not call another tool. '
    + 'Reply in plain text with a concise closing summary (confirmed conclusions, unresolved items, '
    + 'and the next step). A new user message starts a fresh budget.'
}
