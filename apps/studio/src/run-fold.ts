// A run of the executor, as the editor's canvas draws it: the executor's event log folded into the
// ui package's `PipelineUiState` with its own reducer (`pipelineStateReducer` - the same one the
// in-browser `usePipeline` uses), plus the executor's run-level events, which the in-browser run
// does not have: `run.created` (the request), `run.retried` (a failed node runs again: the run is
// running again, the node waits), `run.cancelling`, `run.finished` (done, failed, cancelled).
// Pure: no React, no I/O - tests/run-fold.test.ts drives it.
import {
  createInitialPipelineState,
  pipelineStateReducer,
  type PipelineUiState,
} from '@dudko.dev/agent-web-ui/pipeline'

export type RunEvent = Record<string, unknown> & { type: string; seq?: number }

export interface RunFold {
  state: PipelineUiState
  // The last event folded (its seq): a reconnecting stream resumes after it.
  seq: number
  cancelling: boolean
}

export const emptyFold = (): RunFold => ({
  state: createInitialPipelineState(),
  seq: 0,
  cancelling: false,
})

type Usage = PipelineUiState['usage']

const usageOf = (u: unknown): Usage => {
  const v = (u ?? {}) as Partial<Usage>
  return {
    inputTokens: Number(v.inputTokens ?? 0),
    outputTokens: Number(v.outputTokens ?? 0),
    totalTokens: Number(v.totalTokens ?? 0),
  }
}

export const foldEvent = (fold: RunFold, e: RunEvent): RunFold => {
  if (typeof e.seq === 'number') {
    if (e.seq <= fold.seq) return fold
  }
  const seq = typeof e.seq === 'number' ? e.seq : fold.seq
  const at = (state: PipelineUiState, cancelling = fold.cancelling): RunFold => ({
    state,
    seq,
    cancelling,
  })
  const s = fold.state
  switch (e.type) {
    case 'run.created':
      return at(pipelineStateReducer(s, { type: 'run.start', input: String(e.input ?? '') }))
    case 'run.started':
      return at(s.status === 'running' ? s : { ...s, status: 'running' })
    case 'run.cancelling':
      return at(s, true)
    case 'run.retried': {
      const nodeId = String(e.nodeId)
      const node = s.nodes[nodeId]
      const { error, failedNode, ...rest } = s
      void [error, failedNode]
      return at(
        {
          ...rest,
          status: 'running',
          nodes: node ? { ...s.nodes, [nodeId]: { ...node, status: 'waiting' } } : s.nodes,
          visits: s.visits.map((v) =>
            v.nodeId === nodeId && v.visit === Number(e.visit)
              ? { ...v, status: 'running', error: undefined }
              : v,
          ),
        },
        false,
      )
    }
    case 'run.finished': {
      const status = String(e.status)
      if (status === 'done') {
        return at(
          pipelineStateReducer(s, {
            type: 'run.result',
            result: {
              text: String(e.text ?? ''),
              usage: usageOf(e.usage),
              runs: s.runs,
              outputs: {},
              trace: [],
              ...(e.stoppedBy ? { stoppedBy: e.stoppedBy as 'maxRuns' } : {}),
            },
          }),
          false,
        )
      }
      if (status === 'cancelled') {
        return at(
          pipelineStateReducer(s.status === 'running' ? s : { ...s, status: 'running' }, {
            type: 'run.result',
            result: {
              text: '',
              usage: s.usage,
              runs: s.runs,
              outputs: {},
              trace: [],
              stoppedBy: 'aborted',
            },
          }),
          false,
        )
      }
      const failed = e.failedNode as { nodeId?: string } | undefined
      return at(
        pipelineStateReducer(s, {
          type: 'run.error',
          error: String(e.error ?? 'the run failed'),
          ...(failed?.nodeId ? { nodeId: failed.nodeId } : {}),
        }),
        false,
      )
    }
    default:
      // The engine's events and the node agents' (which carry nodeId / visit): the ui reducer's.
      return at(pipelineStateReducer(s, { type: 'event', event: e as never }))
  }
}

export const foldEvents = (events: RunEvent[], from: RunFold = emptyFold()): RunFold =>
  events.reduce(foldEvent, from)
