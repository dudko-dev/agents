// The executor for the browser tests: examples/pipelines under `wrangler dev` (local only) with a
// scripted model, its CORS open to the Studio's preview origin only. Its address and token go to
// the tests through the environment.
import { existsSync } from 'node:fs'
import { startExecutor, TOKEN } from '../../../examples/pipelines/e2e/harness.ts'
import {
  nodeOf,
  nodeReply,
  stageOf,
  systemOf,
} from '../../../examples/pipelines/tests/helpers/script.ts'

const STUDIO_ORIGIN = `http://127.0.0.1:${Number(process.env.STUDIO_E2E_PORT) || 4176}`

export default async function globalSetup() {
  const executor = await startExecutor(
    (req) => {
      const node = nodeOf(req) ?? 'node'
      const stage = stageOf(req)
      // `flaky` fails until the file its instructions name exists (the test makes it).
      const unlock = /UNLOCK=(\S+)/.exec(systemOf(req))?.[1]
      if (node === 'flaky' && stage === 'executor' && unlock && !existsSync(unlock)) {
        return { status: 503 }
      }
      // `wait` is slow: a cancel lands while it runs.
      if (node === 'wait' && stage === 'executor') return { text: 'late', delayMs: 30_000 }
      // `thinker` says what its answering call asked of the model's reasoning (the node's
      // Thinking, set in the Studio's inspector): the OpenAI-compatible `reasoning_effort`.
      if (node === 'thinker') {
        const effort = (req as { reasoning_effort?: string }).reasoning_effort ?? 'unset'
        return nodeReply(req, { answer: `thinker says ok (reasoning: ${effort})` })
      }
      return nodeReply(req, { answer: `${node} says ok`, route: 'approve' })
    },
    {
      CORS_ORIGINS: STUDIO_ORIGIN,
      NODE_MAX_ATTEMPTS: '1',
      // A hook's token (a Worker secret on a real executor): the Triggers tab shows it is set.
      PIPELINE_HOOK_DEPLOYS: 'studio-e2e-hook-token-0123456789abcdef',
    },
  )
  process.env.EXECUTOR_URL = executor.base
  process.env.EXECUTOR_TOKEN = TOKEN
  return async () => {
    await executor.stop()
  }
}
