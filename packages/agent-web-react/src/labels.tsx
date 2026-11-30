import { createContext, useContext, useMemo } from 'react'
import type { ReactNode } from 'react'
import {
  defaultLabels,
  mergeLabels,
  type AgentLabels,
  type AgentLabelsOverride,
} from '@dudko.dev/agent-web-ui'

// The label DATA (`AgentLabels`, `defaultLabels`, `mergeLabels`) lives in
// `@dudko.dev/agent-web-ui`; this file adds the React side: the provider and the hook.
export { defaultLabels, mergeLabels }
export type { AgentLabels, AgentLabelsOverride }

const LabelsContext = createContext<AgentLabels>(defaultLabels)

export interface AgentLabelsProviderProps {
  labels: AgentLabelsOverride
  children?: ReactNode
}

/** Override labels for every component below (nests: inner providers win). */
export const AgentLabelsProvider = ({ labels, children }: AgentLabelsProviderProps) => {
  const parent = useContext(LabelsContext)
  const value = useMemo(() => mergeLabels(parent, labels), [parent, labels])
  return <LabelsContext.Provider value={value}>{children}</LabelsContext.Provider>
}

/** The labels in effect: the provider's, with a component's own `labels` prop on top. */
export const useLabels = (over?: AgentLabelsOverride): AgentLabels => {
  const ctx = useContext(LabelsContext)
  return useMemo(() => mergeLabels(ctx, over), [ctx, over])
}
