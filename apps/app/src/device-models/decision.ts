import type { IDecisionModel } from '@dudko.dev/agent-web'
import { classifyOnDevice, deviceModelsBuilt } from './client.ts'
import { DEVICE_DECISION_MODEL, DEVICE_MODELS } from './models.ts'
import {
  entailmentDistribution,
  NLI_MAX_OPTIONS,
  nliAnswer,
  nliHypotheses,
  nliPremise,
} from './nli.ts'

export { DEVICE_DECISION_THRESHOLD } from './decision-threshold.ts'

/**
 * The Decisions role ON THIS DEVICE as the core's `IDecisionModel`: the premise and the
 * hypotheses (`nli.ts`) to the classifier in the on-device worker, the softmax of their
 * entailment logits as the probabilities. Nothing leaves the device. A model that is not here
 * throws (`missing`): the core falls back to the ordinary call. Undefined where the host builds no
 * on-device worker (the role is not offered there).
 */
export const deviceDecisionModel = (): IDecisionModel | undefined =>
  deviceModelsBuilt()
    ? {
        name: `device:${DEVICE_MODELS[DEVICE_DECISION_MODEL].label}`,
        decide: async (question, options) => {
          if (question.options.length < 2 || question.options.length > NLI_MAX_OPTIONS)
            throw new Error(`the classifier takes 2 to ${NLI_MAX_OPTIONS} options`)
          const logits = await classifyOnDevice(
            DEVICE_DECISION_MODEL,
            nliPremise(question),
            nliHypotheses(question),
            options.abortSignal,
          )
          // Nothing is billed: no tokens to report.
          return nliAnswer(question, entailmentDistribution(logits))
        },
      }
    : undefined
