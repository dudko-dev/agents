import type { PipelineDefinition } from '@dudko.dev/agent-web'
import {
  definitionToDocument,
  newStudioHandoffId,
  writeStudioHandoffById,
} from '@dudko.dev/agent-web-ui/pipeline-format'

/** Pipeline Studio, on this origin (agent.dudko.dev/studio/ beside /app/). */
export const STUDIO_PATH = '/studio/'

/** The address Studio takes handoff `id` at (it then shows the pipeline's own address). */
export const studioImportPath = (id: string): string => `${STUDIO_PATH}import/${id}`

/**
 * "Open in Studio": the graph's version handed to Pipeline Studio through this origin's shared
 * storage under an id of its own (`writeStudioHandoffById`: validated, one slot per handoff, taken
 * once by Studio within 10 minutes - two graphs opened one after the other never take each
 * other's place), and Studio opened in a new tab at `/studio/import/<id>`: it takes exactly that
 * record, saves it as a new pipeline and shows that pipeline's address. False when it could not
 * be handed (too big, a secret value, storage off) - the sheet's Download JSON is the way then.
 */
export const openInStudio = (definition: PipelineDefinition, version: number): boolean => {
  const document = definitionToDocument(definition as never, { name: `graph-v${version}` })
  const id = newStudioHandoffId()
  let handed = false
  try {
    handed = writeStudioHandoffById(window.localStorage, id, document, Date.now())
  } catch {
    handed = false
  }
  if (handed) window.open(studioImportPath(id), '_blank', 'noopener')
  return handed
}
