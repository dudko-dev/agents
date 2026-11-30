// The Worker: the gateway (fetch) and the classes wrangler.jsonc binds - the session's and the
// limiter's Durable Objects, the turn's and the children's Workflows. The fetch is worker.ts'
// factory with nothing changed (a Worker built on this one wraps it there).
import type { Env } from './env-types.ts'
import { createSwarmFetch } from './worker.ts'

export { LimiterDO, SessionDO } from './durable.ts'
export {
  PipelineNodeWorkflow,
  PipelineWorkflow,
  SubagentWorkflow,
  TurnWorkflow,
} from './workflows.ts'

const swarmFetch = createSwarmFetch()

export default {
  fetch: (request: Request, env: Env): Promise<Response> => swarmFetch(request, env),
} satisfies ExportedHandler<Env>
