// One agent for a subtree: `provideAgent` in the chat's root component, `injectAgent` in the parts
// (the transcript, the composer, the consent prompts) - no prop drilling of a dozen refs.
import { inject, provide, type InjectionKey, type MaybeRefOrGetter } from 'vue'
import type { BrowserAgentConfig } from '@dudko.dev/agent-web'
import { useAgent, type UseAgentOptions, type UseAgentReturn } from './use-agent.js'

/** The key `provideAgent` provides under (for `provide` / `inject` of your own). */
export const AGENT_KEY: InjectionKey<UseAgentReturn> = Symbol('@dudko.dev/agent-web-vue:agent')

/**
 * `useAgent(config, options)`, provided to the component's descendants (`injectAgent`). Returns
 * the same object `useAgent` does. Call it in a component's `setup`.
 */
export const provideAgent = (
  config: MaybeRefOrGetter<BrowserAgentConfig>,
  options?: MaybeRefOrGetter<UseAgentOptions | undefined>,
): UseAgentReturn => {
  const agent = useAgent(config, options)
  provide(AGENT_KEY, agent)
  return agent
}

/** The agent an ancestor provided with `provideAgent`. Throws when none did. */
export const injectAgent = (): UseAgentReturn => {
  const agent = inject(AGENT_KEY, null)
  if (!agent) throw new Error('injectAgent(): no ancestor called provideAgent()')
  return agent
}
