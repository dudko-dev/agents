// The Orchestrator mode's worker side on Temporal: swarm-shared's `orchestrator-host.ts` has the
// rules (what a node may be, the plan and the edits recorded, a visit checked against the record -
// the security boundary, tested and mutation-checked there); this binds them to this worker's own
// narrowing of a node (pipelineNodeConfig).
import type { IAgentConfig, IToolCatalogEntry } from '@dudko.dev/agent'
import type { PipelineNode } from '@dudko.dev/agent/pipeline-engine'
import { orchestratedNodeConfig as sharedNodeConfig } from 'swarm-shared'
import { pipelineNodeConfig } from './pipelines.ts'

export {
  GraphRefused,
  graphNodeMatches,
  graphProblems,
  orchestratedNodeInput,
  orchestratedNodeProblems,
} from 'swarm-shared'

// A node's agent config: the worker's config narrowed to what the node names (GraphRefused for a
// node that names anything the worker's agent does not have).
export const orchestratedNodeConfig = (
  base: IAgentConfig,
  node: PipelineNode,
  catalog: readonly IToolCatalogEntry[] = [],
): IAgentConfig => sharedNodeConfig(base, node, (n) => pipelineNodeConfig(base, n, catalog))
