import type { Experimental_DecisionModel } from 'ai'
import {
  decisionModelFromAiSdk as fromAiSdk,
  type IAiSdkDecisionOptions,
  type IDecisionModel,
} from './decision.js'
import { modelRunContextOf, runSdkDecisionModel } from './model-run.js'

/**
 * `decision.ts`'s adapter over an AI SDK decision model, telling that model the run a question is
 * of (`modelRunContextOf`). Kept apart: `decision.ts` is the same file in the Node package, which
 * has no such mark.
 */
export const decisionModelFromAiSdk = (
  model: Experimental_DecisionModel,
  options: IAiSdkDecisionOptions = {},
): IDecisionModel => ({
  ...fromAiSdk(model, options),
  decide: (question, call) =>
    fromAiSdk(runSdkDecisionModel(model, modelRunContextOf(call)), options).decide(question, call),
})
