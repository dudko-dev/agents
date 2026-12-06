// The executor's HTTP API (examples/pipelines) as the Studio calls it: every request with the
// operator token in `Authorization: Bearer` (never in a URL, never in a cookie), JSON in and out,
// and a run's event stream read through `fetch` (an EventSource cannot send the header) with the
// ui package's SSE parser, resumed after a drop from the last event it saw (`Last-Event-ID`).
import { createSseParser } from '@dudko.dev/agent-web-ui/controller'
import type { PipelineDocument, PipelineFormatIssue } from '@dudko.dev/agent-web-ui/pipeline-format'
import type { RunEvent } from './run-fold.ts'

export interface ExecutorSettings {
  url: string
  token: string
}

export class ExecutorError extends Error {
  readonly status: number
  readonly code: string
  readonly issues: PipelineFormatIssue[]
  constructor(status: number, code: string, message: string, issues: PipelineFormatIssue[] = []) {
    super(message)
    this.name = 'ExecutorError'
    this.status = status
    this.code = code
    this.issues = issues
  }
}

export interface PipelineSummary {
  name: string
  title?: string
  description?: string
  latestVersion: number
  updatedAt: number
}

export interface VersionSummary {
  version: number
  createdAt: number
  title?: string
  nodes: number
}

export type RunStatus = 'queued' | 'running' | 'cancelling' | 'done' | 'failed' | 'cancelled'

/** Who started a run: a person (the API) or a trigger (its name - never a token). */
export type RunOrigin = { kind: 'api' } | { kind: 'schedule' | 'webhook' | 'file'; trigger: string }

export interface RunRecord {
  runId: string
  pipeline: string
  version: number
  origin?: RunOrigin
  // Human steps waiting for an answer now.
  waiting?: number
  input?: string
  status: RunStatus
  attempt: number
  createdAt: number
  updatedAt: number
  endedAt?: number
  text?: string
  error?: string
  failedNode?: { nodeId: string; visit: number }
}

export interface VisitView {
  nodeId: string
  visit: number
  status: 'running' | 'done' | 'failed' | 'stopped' | 'pending' | 'waiting'
  attempts: number
  text?: string
  route?: string
  error?: string
  startedAt?: number
  endedAt?: number
}

export interface Capabilities {
  tools: string[]
  mcpServers: string[]
  secretsStore: boolean
  // Stage 2 of the executor: its triggers and the human step (absent on an older executor).
  triggers?: TriggerKind[]
  humanStep?: boolean
}

export type TriggerKind = 'schedule' | 'webhook' | 'file'

export interface HumanField {
  id: string
  label: string
  type: 'text' | 'textarea' | 'select' | 'checkbox' | 'number'
  required?: boolean
  options?: string[]
  maxLength?: number
  default?: string | number | boolean
}

/** A human step of a run (the executor's `settings.human`): its form, what it shows, its state. */
export interface HumanView {
  nodeId: string
  visit: number
  status: 'waiting' | 'answered' | 'timeout' | 'cancelled'
  spec: {
    kind: 'approval' | 'form'
    prompt: string
    fields: HumanField[]
    timeoutMinutes: number
    onTimeout: 'reject' | 'approve' | 'fail'
  }
  context: string
  askedAt: number
  deadline: number
  answeredAt?: number
  decision?: 'approve' | 'reject'
}

export interface HumanAnswer {
  decision: 'approve' | 'reject'
  note?: string
  values?: Record<string, string | number | boolean>
}

export interface RunFile {
  name: string
  type: string
  size: number
  sha256: string
}

export interface RunView {
  run: RunRecord
  visits: VisitView[]
  human?: HumanView[]
  files?: RunFile[]
  lastSeq: number
}

export interface TriggerFire {
  at: number
  slot?: number
  outcome: 'started' | 'skipped' | 'refused' | 'failed'
  runId?: string
  message?: string
}

/** A trigger as the executor lists it: a hook's path and its token's secret NAME - never a value. */
export interface Trigger {
  name: string
  kind: TriggerKind
  pipeline: string
  version: number | 'latest'
  cron?: string
  input?: string
  paused: boolean
  createdAt: number
  nextAt?: number
  lastRunId?: string
  lastFiredAt?: number
  lastOutcome?: TriggerFire['outcome']
  path?: string
  secret?: string
  tokenSet?: boolean
  fires?: TriggerFire[]
}

export interface TriggerInit {
  name: string
  kind: TriggerKind
  pipeline: string
  version?: number | 'latest'
  cron?: string
  input?: string
}

/** The executor's address as typed: https anywhere, http on this machine only. */
export const executorUrlProblem = (url: string): string | undefined => {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return 'not an address'
  }
  if (u.protocol === 'https:') return undefined
  if (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))
    return undefined
  return 'https, or http on this machine (localhost)'
}

const trimmed = (url: string): string => url.replace(/(?<!\/)\/+$/, '')

/** A run in one of these is over: its event stream ending means it is. */
export const RUN_OVER: readonly RunStatus[] = ['done', 'failed', 'cancelled']

type FollowEnd = 'ended' | 'dropped' | 'unauthorised'

export interface FollowOptions {
  // The run is over (its stream ended and the run says so).
  onEnd?: () => void
  // The stream dropped while the run goes on: re-read the run; a reconnect follows.
  onDrop?: () => void
  // The executor refused the token (401 / 403): the follow stops.
  onUnauthorised?: () => void
  minDelayMs?: number
  maxDelayMs?: number
}

export const createExecutorClient = (s: ExecutorSettings, fetchImpl: typeof fetch = fetch) => {
  const base = trimmed(s.url)
  const headers = (json: boolean): HeadersInit => ({
    authorization: `Bearer ${s.token}`,
    ...(json ? { 'content-type': 'application/json' } : {}),
  })
  const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    let res: Response
    try {
      res = await fetchImpl(`${base}${path}`, {
        method,
        headers: headers(body !== undefined),
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        credentials: 'omit',
        cache: 'no-store',
      })
    } catch {
      throw new ExecutorError(
        0,
        'unreachable',
        'the executor did not answer (its address, CORS_ORIGINS, or it is down)',
      )
    }
    const text = await res.text()
    let json: unknown
    try {
      json = text ? JSON.parse(text) : {}
    } catch {
      throw new ExecutorError(
        res.status,
        'not_json',
        `the executor answered ${res.status}, not JSON`,
      )
    }
    if (!res.ok) {
      const e = (
        json as { error?: { code?: string; message?: string; issues?: PipelineFormatIssue[] } }
      ).error
      throw new ExecutorError(
        res.status,
        e?.code ?? 'error',
        e?.message ?? `HTTP ${res.status}`,
        e?.issues ?? [],
      )
    }
    return json as T
  }
  return {
    health: () => call<{ ok: boolean }>('GET', '/v1/health'),
    capabilities: () => call<Capabilities>('GET', '/v1/capabilities'),
    pipelines: async () =>
      (await call<{ pipelines: PipelineSummary[] }>('GET', '/v1/pipelines')).pipelines,
    pipeline: (name: string) =>
      call<PipelineSummary & { versions: VersionSummary[] }>(
        'GET',
        `/v1/pipelines/${encodeURIComponent(name)}`,
      ),
    version: (name: string, version: number | 'latest') =>
      call<{ name: string; version: number; document: PipelineDocument }>(
        'GET',
        `/v1/pipelines/${encodeURIComponent(name)}/versions/${version}`,
      ),
    save: (doc: PipelineDocument) =>
      call<{ name: string; version: number; warnings: PipelineFormatIssue[] }>(
        'POST',
        '/v1/pipelines',
        doc,
      ),
    startRun: (name: string, version: number, input: string) =>
      call<{ run: RunRecord }>(
        'POST',
        `/v1/pipelines/${encodeURIComponent(name)}/versions/${version}/runs`,
        {
          input,
        },
      ),
    runs: async (pipeline?: string) =>
      (
        await call<{ runs: RunRecord[] }>(
          'GET',
          `/v1/runs${pipeline ? `?pipeline=${encodeURIComponent(pipeline)}` : ''}`,
        )
      ).runs,
    run: (runId: string) => call<RunView>('GET', `/v1/runs/${runId}`),
    /** The runs with a human step waiting for an answer. */
    waiting: async () => (await call<{ runs: RunRecord[] }>('GET', '/v1/waiting')).runs,
    /** Answer a human step (the operator token, like every call). */
    answer: (runId: string, nodeId: string, visit: number, answer: HumanAnswer) =>
      call<{ run: RunRecord; woken: boolean }>(
        'POST',
        `/v1/runs/${runId}/nodes/${encodeURIComponent(nodeId)}/answer`,
        { visit, ...answer },
      ),
    triggers: async () => (await call<{ triggers: Trigger[] }>('GET', '/v1/triggers')).triggers,
    addTrigger: (t: TriggerInit) =>
      call<{ trigger: Trigger; warnings: PipelineFormatIssue[] }>('POST', '/v1/triggers', t),
    removeTrigger: (name: string) =>
      call<{ removed: string }>('DELETE', `/v1/triggers/${encodeURIComponent(name)}`),
    pauseTrigger: (name: string, paused: boolean) =>
      call<{ trigger: Trigger }>(
        'POST',
        `/v1/triggers/${encodeURIComponent(name)}/${paused ? 'pause' : 'resume'}`,
      ),
    cancel: (runId: string) => call<{ run: RunRecord }>('POST', `/v1/runs/${runId}/cancel`),
    retry: (runId: string, nodeId: string) =>
      call<{ run: RunRecord }>(
        'POST',
        `/v1/runs/${runId}/nodes/${encodeURIComponent(nodeId)}/retry`,
      ),
    /**
     * Follow a run's events from `after`: each one to `onEvent`, in order. The stream ending is NOT
     * taken as the run's end: the run is read again, and only a run that is over (`done`, `failed`,
     * `cancelled`, or gone) ends the follow (`onEnd`). Any other end or error is a drop: `onDrop`
     * (re-read what you show), then a reconnect from the last event seen, with a backoff. A 401 /
     * 403 stops for good (`onUnauthorised`): a token that was refused is not sent again and again.
     */
    follow: (
      runId: string,
      after: number,
      onEvent: (e: RunEvent) => void,
      o: FollowOptions = {},
    ): (() => void) => {
      const ctrl = new AbortController()
      let last = after
      let delay = o.minDelayMs ?? 500
      const maxDelay = o.maxDelayMs ?? 10_000
      // How the run stands now, when its stream ended: over, live (a drop), or refused.
      const settle = async (): Promise<FollowEnd> => {
        try {
          const v = await call<{ run: RunRecord }>('GET', `/v1/runs/${runId}`)
          return RUN_OVER.includes(v.run.status) ? 'ended' : 'dropped'
        } catch (err) {
          if (err instanceof ExecutorError) {
            if (err.status === 401 || err.status === 403) return 'unauthorised'
            if (err.status === 404) return 'ended'
          }
          return 'dropped'
        }
      }
      const once = async (): Promise<FollowEnd> => {
        const res = await fetchImpl(`${base}/v1/runs/${runId}/events`, {
          headers: {
            ...headers(false),
            'last-event-id': String(last),
            accept: 'text/event-stream',
          },
          signal: ctrl.signal,
          credentials: 'omit',
          cache: 'no-store',
        })
        if (res.status === 401 || res.status === 403) return 'unauthorised'
        if (res.status === 404) return 'ended'
        if (!res.ok || !res.body) return 'dropped'
        const parser = createSseParser((frame) => {
          try {
            const e = JSON.parse(frame.data) as RunEvent
            if (typeof e.seq === 'number' && e.seq <= last) return
            if (typeof e.seq === 'number') last = e.seq
            delay = o.minDelayMs ?? 500
            onEvent(e)
          } catch {
            // not ours
          }
        })
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
        for (;;) {
          const { value, done } = await reader.read()
          if (done) return settle()
          parser.push(value)
        }
      }
      void (async () => {
        while (!ctrl.signal.aborted) {
          let how: FollowEnd
          try {
            how = await once()
          } catch {
            how = 'dropped'
          }
          if (ctrl.signal.aborted) return
          if (how === 'ended') {
            o.onEnd?.()
            return
          }
          if (how === 'unauthorised') {
            o.onUnauthorised?.()
            return
          }
          o.onDrop?.()
          await new Promise((r) => setTimeout(r, delay))
          delay = Math.min(delay * 2, maxDelay)
        }
      })()
      return () => ctrl.abort()
    },
  }
}

export type ExecutorClient = ReturnType<typeof createExecutorClient>
