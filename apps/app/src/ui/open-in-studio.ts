import type { PipelineDefinition } from '@dudko.dev/agent-web'
import { definitionToDocument, writeStudioHandoff } from '@dudko.dev/agent-web-ui/pipeline-format'

/** Pipeline Studio, on this origin (agent.dudko.dev/studio/ beside /app/). */
export const STUDIO_PATH = '/studio/'

/**
 * "Open in Studio": the graph's version handed to Pipeline Studio through this origin's shared
 * storage (`writeStudioHandoff`: validated, one slot, taken once by Studio within 10 minutes) and
 * Studio opened in a new tab. False when it could not be handed (too big, a secret value, storage
 * off) - the sheet's Download JSON is the way then.
 */
export const openInStudio = (definition: PipelineDefinition, version: number): boolean => {
  const document = definitionToDocument(definition as never, { name: `graph-v${version}` })
  let handed = false
  try {
    handed = writeStudioHandoff(window.localStorage, document, Date.now())
  } catch {
    handed = false
  }
  if (handed) window.open(STUDIO_PATH, '_blank', 'noopener')
  return handed
}
