/**
 * @local/dsh-step-budget — a per-turn model-step budget for DSH agents.
 *
 * A warning is added to the prompt near the configured budget; on the final
 * budgeted step tools are blocked by a guard and the model is told to answer.
 * One grace step lets it produce that closing answer after a blocked call.
 * A new user turn starts a fresh budget.
 */

import z from '@deepseek-ai/schemastery'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { DEFAULTS, normalizeConfig } from './lib/budget.js'
import { installStepBudget } from './lib/engine.js'

export const name = 'dsh-step-budget'
export const inject = ['tools']

export const Config = z.object({
  enabled: z.boolean().default(DEFAULTS.enabled),
  maxSteps: z.number().default(DEFAULTS.maxSteps),
  warnRatio: z.number().default(DEFAULTS.warnRatio),
  graceSteps: z.number().default(DEFAULTS.graceSteps),
  announceStart: z.boolean().default(DEFAULTS.announceStart),
})

export { DEFAULTS, normalizeConfig, classifyStep, warnStepFor, blocksToolsAt, noticeText, blockedToolReason } from './lib/budget.js'

/**
 * @param ctx - plugin context.
 * @param rawConfig - Loader row config, validated here as well as by Config.
 */
export function apply(ctx, rawConfig = {}) {
  const config = normalizeConfig(rawConfig)
  if (!config.enabled) return
  installStepBudget(ctx, config, createUserMessage)
}
