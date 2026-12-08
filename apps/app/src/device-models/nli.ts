/**
 * The Decisions role ON THIS DEVICE: a zero-shot NLI classifier (mDeBERTa-v3 XNLI, multilingual)
 * answers the agent's closed questions. Pure: what the model is given and how its answer is read -
 * the worker runs it (`worker-main.ts`), `decision.ts` makes it the core's `IDecisionModel`.
 *
 * An NLI model judges whether a HYPOTHESIS follows from a PREMISE. The premise is what the
 * question is about (the request, for the triage; the end of the plan's record, for the replan);
 * each option is a hypothesis. The probabilities are the softmax of the ENTAILMENT logits over
 * the options (transformers.js' zero-shot pipeline, single label): a real distribution the model
 * computed, so the core's threshold means something. It is a weaker judge than a decision model
 * made for this: its threshold is the one measured on the agent's own questions
 * (`DEVICE_DECISION_THRESHOLD`, `tests/decision-device.test.ts`).
 */

/** What the model reads at most of the premise: mDeBERTa takes 512 tokens with the hypothesis. */
export const NLI_PREMISE_CHARS = 1_200

/** The longest hypothesis sent. */
export const NLI_HYPOTHESIS_CHARS = 300

/** At most this many options (a pipeline's routes); more are not asked. */
export const NLI_MAX_OPTIONS = 12

interface NliQuestion {
  id: string
  prompt: string
  options: readonly { id: string; description?: string }[]
  context?: string
}

/**
 * The agent's own questions as statements an NLI model can judge (the option descriptions are
 * written for a decision API: instructions, not claims). Anything else - a pipeline's routes -
 * uses its descriptions as they are.
 */
const HYPOTHESES: Record<string, Record<string, string>> = {
  // Chosen among three wordings on the labelled set (the test's numbers); this one separated the
  // triage best.
  triage: {
    direct: 'This is a short question or a single small action.',
    plan: 'This asks for several different tasks to be done one after another.',
    graph: 'This is a large project for several agents working together.',
  },
  replan: {
    continue: 'More steps of the plan are still needed.',
    finish: 'Everything the user asked for has been done.',
    revise: 'A step failed.',
  },
}

const clip = (text: string, max: number): string => (text.length > max ? text.slice(0, max) : text)

/**
 * The premise: for the triage, the request itself (the part after "The request:"); otherwise the
 * END of the context (the latest results), bounded.
 */
export const nliPremise = (question: NliQuestion): string => {
  const context = (question.context ?? question.prompt).trim()
  const marker = context.lastIndexOf('The request:')
  const body =
    question.id === 'triage' && marker >= 0
      ? context.slice(marker + 'The request:'.length).trim()
      : context
  return body.length > NLI_PREMISE_CHARS ? body.slice(-NLI_PREMISE_CHARS) : body
}

/** One hypothesis per option, in the options' order. */
export const nliHypotheses = (question: NliQuestion): string[] =>
  question.options.map((o) =>
    clip(HYPOTHESES[question.id]?.[o.id] ?? o.description?.trim() ?? o.id, NLI_HYPOTHESIS_CHARS),
  )

/** The softmax of the options' entailment logits: their probabilities, summing to 1. */
export const entailmentDistribution = (logits: readonly number[]): number[] => {
  if (!logits.length || logits.some((x) => typeof x !== 'number' || !Number.isFinite(x)))
    throw new Error('not a distribution')
  const top = Math.max(...logits)
  const exps = logits.map((x) => Math.exp(x - top))
  const sum = exps.reduce((a, b) => a + b, 0)
  return exps.map((e) => e / sum)
}

/** The choice and its probability. */
export const nliAnswer = (
  question: NliQuestion,
  probabilities: readonly number[],
): { choice: string; confidence: number } => {
  if (probabilities.length !== question.options.length) throw new Error('one score per option')
  let best = 0
  for (let i = 1; i < probabilities.length; i++)
    if (probabilities[i]! > probabilities[best]!) best = i
  return { choice: question.options[best]!.id, confidence: probabilities[best]! }
}
