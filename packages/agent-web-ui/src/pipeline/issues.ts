// What the editor shows of a definition's check: the core's errors and warnings, except that a
// LOOP the limits bound is a note, not a warning. The core's `validatePipeline` reports every
// cycle (code `cycle`); the engine stops each one at `limits.maxNodeVisits` / `limits.maxRuns`
// (its defaults when a definition sets none), so a loop with a finite bound is what the author
// meant - a review loop, a retry - and says so as information. A cycle with no finite bound (a
// host's own `validate` on a definition the core's caps do not reach) stays a warning.
import {
  PIPELINE_LIMITS,
  type PipelineDefinition,
  type PipelineIssue,
  type PipelineValidation,
} from '@dudko.dev/agent-web'

/** A note: information about the definition, nothing to fix. */
export interface PipelineNote {
  /** The core's issue it stands for (where it leads: its node or edge). */
  issue: PipelineIssue
  kind: 'loop-bounded'
  /** The bound: visits per node and node runs in total. */
  maxNodeVisits: number
  maxRuns: number
}

export interface PipelineIssueView {
  errors: PipelineIssue[]
  warnings: PipelineIssue[]
  notes: PipelineNote[]
}

const finiteBound = (value: number | undefined, fallback: number): number | undefined => {
  const bound = value ?? fallback
  return Number.isInteger(bound) && bound >= 1 ? bound : undefined
}

/** The loop's effective bound, or undefined when the definition has none the engine applies. */
export const pipelineLoopBound = (
  def: Pick<PipelineDefinition, 'limits'>,
): { maxNodeVisits: number; maxRuns: number } | undefined => {
  const maxNodeVisits = finiteBound(def.limits?.maxNodeVisits, PIPELINE_LIMITS.maxNodeVisits)
  const maxRuns = finiteBound(def.limits?.maxRuns, PIPELINE_LIMITS.maxRuns)
  return maxNodeVisits !== undefined && maxRuns !== undefined
    ? { maxNodeVisits, maxRuns }
    : undefined
}

/** The check as the editor shows it: a bounded loop moved from the warnings to the notes. */
export const pipelineIssueView = (
  def: Pick<PipelineDefinition, 'limits'>,
  validation: PipelineValidation,
): PipelineIssueView => {
  const bound = pipelineLoopBound(def)
  const warnings: PipelineIssue[] = []
  const notes: PipelineNote[] = []
  for (const issue of validation.warnings) {
    if (issue.code === 'cycle' && bound) notes.push({ issue, kind: 'loop-bounded', ...bound })
    else warnings.push(issue)
  }
  return { errors: validation.errors, warnings, notes }
}
