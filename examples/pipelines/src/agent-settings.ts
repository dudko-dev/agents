// A node's `settings.agent` (the format's agent settings, set in Pipeline Studio) applied to the
// node's agent config here, as Studio applies it in the page (`apps/studio/src/node-tools.ts`):
// the same fields and the same default output cap. Not every default is the same: unset
// `maxSteps` is Studio's 8 in the page but the worker's `AGENT_MAX_STEPS_PER_TASK` here.
//
// - `maxOutputTokens` -> `limits.perCall.executor` / `.synthesizer` (0 = no cap of ours);
// - `maxSteps` -> `maxStepsPerTask`;
// - `thinking` -> `thinking` (`off` = the core's 'none'; a node that thinks gets no default cap:
//   reasoning counts against it). It also governs the node's route call (the replanner stage),
//   and it replaces the worker's `stageThinking` (per-stage entries would win over it).
// - `planning` -> `planning` (`false`: no planner call, one step that is the whole task).
// - `synthesize` -> `synthesize` (`false`: no synthesizer call, the steps' own words are the
//   node's output).
// - `temperature` is NOT applied: the Node core has no temperature setting (the provider's
//   default is used) - `ignoredAgentSettings` names it, and the Worker's log says so.
//
// Unset: the worker's own config (`maxSteps`: `AGENT_MAX_STEPS_PER_TASK`; a `useAgentSetup` worker
// may set `limits.perCall`), and for the output cap, when neither sets one, NODE_OUTPUT_CAP - a node writes a whole file in ONE tool call, and the core's default (a share of
// the window) cut such calls off. Only valid values are read (`nodeAgentSettingsOf`): the format's
// validator has refused the rest when the version was saved.
import type { IAgentConfig } from '@dudko.dev/agent'
import { nodeAgentSettingsOf } from '@dudko.dev/agent-web-ui/pipeline-format'

/** The output cap of a node's calls when neither the node nor the worker sets one (Studio's). */
export const NODE_OUTPUT_CAP = 16_000

const capOf = (stage: 'executor' | 'synthesizer', tokens: number | undefined) =>
  tokens === undefined ? {} : { [stage]: tokens }

export const withNodeAgentSettings = (
  config: IAgentConfig,
  settings: Record<string, unknown> | undefined,
): IAgentConfig => {
  const a = nodeAgentSettingsOf(settings)
  const perCall = config.limits?.perCall ?? {}
  // A node that thinks keeps the core's rule (no cap of ours: reasoning counts against it).
  const thinks = a.thinking !== undefined && a.thinking !== 'off'
  const cap = (own: number | undefined) =>
    a.maxOutputTokens ?? own ?? (thinks ? undefined : NODE_OUTPUT_CAP)
  // A node that names its thinking means every call of it: the worker's per-stage entries
  // (`stageThinking`, which win over `thinking` in the core) would quietly override it.
  const { stageThinking, ...rest } = config
  return {
    ...(a.thinking ? rest : { ...rest, ...(stageThinking ? { stageThinking } : {}) }),
    limits: {
      ...config.limits,
      perCall: {
        ...perCall,
        ...capOf('executor', cap(perCall.executor)),
        ...capOf('synthesizer', cap(perCall.synthesizer)),
      },
    },
    ...(a.maxSteps !== undefined ? { maxStepsPerTask: a.maxSteps } : {}),
    // `off` is the core's explicit 'none' (`false` = the provider's default).
    ...(a.thinking ? { thinking: a.thinking === 'off' ? ('none' as const) : a.thinking } : {}),
    ...(a.planning !== undefined ? { planning: a.planning } : {}),
    ...(a.synthesize !== undefined ? { synthesize: a.synthesize } : {}),
  }
}

/** The fields of a node's `settings.agent` this executor does not apply. */
export const ignoredAgentSettings = (settings: Record<string, unknown> | undefined): string[] =>
  nodeAgentSettingsOf(settings).temperature !== undefined ? ['temperature'] : []
