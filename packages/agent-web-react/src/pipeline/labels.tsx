import { createContext, useContext, useMemo } from 'react'
import type { ReactNode } from 'react'
import {
  defaultPipelineLabels,
  mergePipelineLabels,
  type PipelineLabels,
  type PipelineLabelsOverride,
} from '@dudko.dev/agent-web-ui/pipeline'

// The label DATA (`PipelineLabels`, `defaultPipelineLabels`, `mergePipelineLabels`) lives in
// `@dudko.dev/agent-web-ui/pipeline`; this file adds the React side: the provider and the hook.
export { defaultPipelineLabels, mergePipelineLabels }
export type { PipelineLabels, PipelineLabelsOverride }

const LabelsContext = createContext<PipelineLabels>(defaultPipelineLabels)

export interface PipelineLabelsProviderProps {
  labels: PipelineLabelsOverride
  children?: ReactNode
}

/** Override labels for every pipeline component below (nests: inner providers win). */
export const PipelineLabelsProvider = ({ labels, children }: PipelineLabelsProviderProps) => {
  const parent = useContext(LabelsContext)
  const value = useMemo(() => mergePipelineLabels(parent, labels), [parent, labels])
  return <LabelsContext.Provider value={value}>{children}</LabelsContext.Provider>
}

/** The labels in effect: the provider's, with a component's own `labels` prop on top. */
export const usePipelineLabels = (over?: PipelineLabelsOverride): PipelineLabels => {
  const ctx = useContext(LabelsContext)
  return useMemo(() => mergePipelineLabels(ctx, over), [ctx, over])
}
