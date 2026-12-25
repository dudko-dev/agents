// The executor's HTTP API as a fetch-style handler over ports: the Worker wires the ports to its
// Durable Objects and Workflows (index.ts), the unit tests to in-memory cores. Every route needs an
// operator token (`Authorization: Bearer`, constant-time, swarm-shared's check); a browser may call
// only from an EXACT origin of CORS_ORIGINS (another origin is refused, not just left without CORS
// headers). A preflight (OPTIONS) carries no data and needs no token - browsers send none.
//
// What is never done: a request body is never logged; a definition is stored only after the zod
// schema, the format's validator (which refuses secret VALUES) and the engine's own check passed;
// a run never starts while a name it references does not resolve (a secret: a name of the
// executor's store, secrets.ts).
import { checkHumanAnswer, type IHumanAnswer } from './human.ts'
import {
  base64Of,
  fileInput,
  hexOf,
  hookSecretName,
  hookTokenFrom,
  hookTokenMatches,
  readBounded,
  safeFileName,
  webhookInput,
} from './hooks.ts'
import { createRunStarter } from './start.ts'
import {
  TRIGGER_NAME,
  type IFire,
  type ITrigger,
  type ITriggerInit,
  type ITriggerLimits,
  type TriggerResult,
} from './triggers.ts'
import {
  documentToDefinition,
  pipelineDocumentJsonSchema,
  PIPELINE_SCHEMA_VERSION,
  unresolvedReferences,
  validatePipelineDocument,
  type PipelineDocument,
  type PipelineFormatIssue,
  type PipelineResolvers,
} from '@dudko.dev/agent-web-ui/pipeline-format'
import {
  corsHeaders,
  createBearerCheck,
  errorMessage,
  errorResponse,
  HttpError,
  jsonResponse,
  readJson,
  type ILogger,
} from 'swarm-shared'
import type { IPipelineSummary, IRunSummary, IVersionSummary } from './catalog.ts'
import type { IExecutorConfig } from './config.ts'
import { pipelineDocumentZod, zodIssues } from './format-zod.ts'
import type { IFileView, IRunInit, IRunRecord, IRunView, Result } from './run.ts'

export interface ICatalogPort {
  save(
    doc: PipelineDocument,
  ): Promise<{ ok: true; version: number; created: boolean } | { ok: false; message: string }>
  list(): Promise<IPipelineSummary[]>
  pipeline(name: string): Promise<(IPipelineSummary & { versions: IVersionSummary[] }) | undefined>
  latestVersion(name: string): Promise<number | undefined>
  version(name: string, version: number): Promise<PipelineDocument | undefined>
  indexRun(run: IRunRecord): Promise<void>
  runs(o: { pipeline?: string; limit: number; waiting?: boolean }): Promise<IRunSummary[]>
}

export interface ITriggersPort {
  create(init: ITriggerInit, limits: ITriggerLimits): Promise<TriggerResult<ITrigger>>
  list(): Promise<ITrigger[]>
  get(name: string): Promise<(ITrigger & { fires: IFire[] }) | undefined>
  remove(name: string): Promise<boolean>
  setPaused(name: string, paused: boolean): Promise<TriggerResult<ITrigger>>
  hookTake(
    name: string,
    perMinute: number,
  ): Promise<
    | { ok: true; trigger: ITrigger }
    | { ok: false; error: 'not_found' | 'paused' | 'rate_limited'; retryAfterS?: number }
  >
  recordFire(name: string, fire: IFire): Promise<void>
}

export interface IRunApiPort {
  create(init: IRunInit): Promise<Result<IRunRecord>>
  view(): Promise<IRunView | undefined>
  cancel(): Promise<Result<IRunRecord>>
  retry(nodeId: string): Promise<Result<IRunRecord>>
  // The attempt's Workflow did not start: the run ends failed (a retry: failed again at its node).
  startFailed(attempt: number, error: string): Promise<Result<IRunRecord>>
  // A person's answer to a human step (checked against its spec here first).
  humanAnswer(
    nodeId: string,
    visit: number,
    answer: IHumanAnswer,
  ): Promise<Result<{ run: IRunRecord; attempt: number }>>
  // The human steps waiting now (a cancel wakes each).
  waitingHuman(): Promise<{ nodeId: string; visit: number; attempt: number }[]>
  // A file the run starts with (only while it is queued).
  putFile(file: IFileView & { base64: string }): Promise<Result<IFileView>>
  // The run's event stream (SSE), answered by the run's object.
  stream(request: Request): Promise<Response>
}

export interface IEngineIssue {
  code: string
  message: string
  nodeId?: string
  edgeId?: string
  edgeIndex?: number
}

export interface IApiDeps {
  config: () => IExecutorConfig
  catalog: ICatalogPort
  run: (runId: string) => IRunApiPort
  // Start the Workflow instance of a run's attempt (idempotent: the same id twice is one).
  startAttempt: (runId: string, attempt: number) => Promise<void>
  // What this executor resolves (tools, MCP servers, skills, models, secrets).
  resolvers: () => PipelineResolvers & { toolNames: string[]; mcpServerNames: string[] }
  // The core's check of the engine definition (`validatePipeline`): its errors.
  engineIssues: (definition: unknown) => IEngineIssue[]
  // A reason a valid definition cannot run on this executor (e.g. what a node mounts).
  runProblem?: (doc: PipelineDocument) => string | undefined
  newRunId: () => string
  log: ILogger
  // The triggers' object (triggers.ts).
  triggers: ITriggersPort
  // A hook's token: the Worker secret `PIPELINE_HOOK_<NAME>` (hooks.ts), never stored or listed.
  hookToken: (trigger: string) => string | undefined
  // Wake a waiting human step's Workflow (an answer, a cancel): an event to the attempt's instance.
  wakeHuman: (runId: string, attempt: number, nodeId: string, visit: number) => Promise<void>
}

export const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const NAME = /^[a-z][a-z0-9_-]{0,63}$/
const NODE = /^[A-Za-z0-9_-]{1,64}$/
export const INPUT_MAX_CHARS = 100_000

const invalid = (
  code: string,
  message: string,
  issues: unknown[],
): HttpError & { issues?: unknown } => {
  const e = new HttpError(422, code, message) as HttpError & { issues?: unknown }
  e.issues = issues
  return e
}

const engineToFormat = (doc: PipelineDocument, i: IEngineIssue): PipelineFormatIssue => {
  const node = i.nodeId ? doc.nodes.findIndex((n) => n.id === i.nodeId) : -1
  const edge =
    i.edgeIndex !== undefined
      ? i.edgeIndex
      : i.edgeId
        ? doc.edges.findIndex((e) => e.id === i.edgeId)
        : -1
  return {
    path: edge >= 0 ? `/edges/${edge}` : node >= 0 ? `/nodes/${node}` : '',
    code: 'type',
    message: `${i.message} (${i.code})`,
  }
}

const refusalStatus = (r: Result<unknown> & { ok: false }): number =>
  r.error === 'not_found' ? 404 : 409

export const createApiHandler = (deps: IApiDeps) => {
  let bearer: ((h: string | undefined) => Promise<boolean>) | undefined
  let bearerFor: string[] | undefined

  // A definition, checked three ways (shape, format, engine): the document, or a 422.
  const checkDocument = (body: unknown): PipelineDocument => {
    const parsed = pipelineDocumentZod.safeParse(body)
    // The format's own issues are clearer (and it refuses secret values): asked first.
    const v = validatePipelineDocument(body)
    if (!v.ok) {
      throw invalid('invalid_definition', 'the definition is not valid', v.errors)
    }
    if (!parsed.success) {
      throw invalid('invalid_definition', 'the definition is not valid', zodIssues(parsed.error))
    }
    const doc = v.document
    const engine = deps.engineIssues(documentToDefinition(doc))
    if (engine.length) {
      throw invalid(
        'invalid_definition',
        'the engine refuses the definition',
        engine.map((i) => engineToFormat(doc, i)),
      )
    }
    return doc
  }

  const starter = createRunStarter({
    catalog: deps.catalog,
    run: deps.run,
    startAttempt: deps.startAttempt,
    resolvers: deps.resolvers,
    ...(deps.runProblem ? { runProblem: deps.runProblem } : {}),
    log: deps.log,
  })
  const index = starter.index

  const startOrThrow = async (req: Parameters<typeof starter.start>[0]) => {
    const r = await starter.start(req)
    if (r.ok) return r
    if (r.issues) throw invalid(r.code, r.message, r.issues)
    throw new HttpError(r.status, r.code, r.message)
  }

  // Wake every human step of a run that waits (after a cancel: each sees the run is cancelling).
  const wakeAll = async (runId: string): Promise<void> => {
    for (const w of await deps.run(runId).waitingHuman()) {
      await wake(runId, w.attempt, w.nodeId, w.visit)
    }
  }
  const wake = async (runId: string, attempt: number, nodeId: string, visit: number) => {
    for (let i = 0; i < 2; i++) {
      try {
        await deps.wakeHuman(runId, attempt, nodeId, visit)
        return true
      } catch (err) {
        deps.log.warn('human step wake failed', { runId, node: nodeId, error: errorMessage(err) })
      }
    }
    // The answer is on record: the step reads it when its wait runs out.
    return false
  }

  const limitsOf = (cfg: IExecutorConfig): ITriggerLimits => ({
    maxTriggers: cfg.maxTriggers,
    maxSchedules: cfg.maxSchedules,
    scheduleMinIntervalMs: cfg.scheduleMinIntervalMs,
  })

  // A trigger as the API shows it: a hook's URL path and the NAME of its token's secret, and
  // whether that secret is set - never its value.
  const triggerView = (t: ITrigger) =>
    t.kind === 'schedule'
      ? t
      : {
          ...t,
          path: `/v1/hooks/${t.name}`,
          secret: hookSecretName(t.name),
          tokenSet: deps.hookToken(t.name) !== undefined,
        }

  const triggerInit = (body: unknown): ITriggerInit => {
    const b = (body ?? {}) as Record<string, unknown>
    const bad = (m: string) => new HttpError(400, 'invalid_trigger', m)
    if (typeof b !== 'object' || Array.isArray(b)) throw bad('send a trigger object')
    for (const k of Object.keys(b)) {
      if (!['name', 'kind', 'pipeline', 'version', 'cron', 'input'].includes(k)) {
        throw bad(`${k} is not a field of a trigger`)
      }
    }
    if (typeof b.name !== 'string' || !TRIGGER_NAME.test(b.name)) {
      throw bad('name: ^[a-z][a-z0-9-]{0,39}$')
    }
    if (b.kind !== 'schedule' && b.kind !== 'webhook' && b.kind !== 'file') {
      throw bad('kind: "schedule", "webhook" or "file"')
    }
    if (typeof b.pipeline !== 'string' || !NAME.test(b.pipeline)) throw bad('pipeline: a name')
    const version = b.version ?? 'latest'
    if (version !== 'latest' && !(Number.isInteger(version) && (version as number) >= 1)) {
      throw bad('version: a version number or "latest"')
    }
    if (b.cron !== undefined && typeof b.cron !== 'string') throw bad('cron: a string')
    if (b.input !== undefined && typeof b.input !== 'string') throw bad('input: a string')
    return {
      name: b.name,
      kind: b.kind,
      pipeline: b.pipeline,
      version: version as number | 'latest',
      ...(b.cron !== undefined ? { cron: b.cron as string } : {}),
      ...(b.input !== undefined ? { input: b.input as string } : {}),
    }
  }

  // ── A hook call (no operator token: the hook's own, hooks.ts) ────────────────
  const hook = async (
    request: Request,
    url: URL,
    cfg: IExecutorConfig,
    name: string,
    pathToken: string | undefined,
  ): Promise<Response> => {
    if (request.method !== 'POST') throw new HttpError(405, 'method', 'POST to a hook')
    // The same answer for an unknown hook and a wrong token: neither is told apart.
    const expected = TRIGGER_NAME.test(name) ? deps.hookToken(name) : undefined
    if (!(await hookTokenMatches(expected, hookTokenFrom(request, pathToken)))) {
      throw new HttpError(401, 'unauthorized', "the hook's token is required", {
        'www-authenticate': 'Bearer',
      })
    }
    const taken = await deps.triggers.hookTake(name, cfg.hookRatePerMinute)
    if (!taken.ok) {
      if (taken.error === 'rate_limited') {
        throw new HttpError(429, 'rate_limited', 'too many runs from this hook: try later', {
          'retry-after': String(taken.retryAfterS ?? 60),
        })
      }
      if (taken.error === 'paused') throw new HttpError(409, 'paused', 'the hook is paused')
      throw new HttpError(404, 'not_found', 'no such hook')
    }
    const t = taken.trigger
    const type = (request.headers.get('content-type') ?? '').split(';')[0]!.trim().slice(0, 100)
    const bytes = await readBounded(
      request,
      t.kind === 'file' ? cfg.fileMaxBytes : cfg.webhookMaxBodyBytes,
    )
    if (!bytes.byteLength) throw new HttpError(400, 'empty', 'the body is empty')
    const runId = deps.newRunId()
    let input: string
    let file: (IFileView & { base64: string }) | undefined
    if (t.kind === 'file') {
      const fileName = safeFileName(
        request.headers.get('x-file-name') ?? url.searchParams.get('name'),
      )
      const fileType = type || 'application/octet-stream'
      input = fileInput(t.name, fileName, fileType, bytes.byteLength)
      file = {
        name: fileName,
        type: fileType,
        size: bytes.byteLength,
        sha256: hexOf(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))),
        base64: base64Of(bytes),
      }
    } else {
      input = webhookInput(t.name, bytes, type)
    }
    const r = await starter.start({
      pipeline: t.pipeline,
      version: t.version,
      input,
      origin: { kind: t.kind, trigger: t.name },
      runId,
      ...(file ? { file } : {}),
    })
    const at = Date.now()
    await deps.triggers
      .recordFire(
        t.name,
        r.ok
          ? { at, outcome: 'started', runId }
          : { at, outcome: r.status === 503 ? 'failed' : 'refused', message: r.message },
      )
      .catch(() => {})
    if (!r.ok) {
      // What a caller outside is told: a code, not the definition's problems.
      throw new HttpError(
        r.status === 503 ? 503 : 422,
        r.status === 503 ? r.code : 'refused',
        r.status === 503 ? r.message : 'the pipeline cannot run now: see the trigger in Studio',
      )
    }
    deps.log.info('hook run', { trigger: t.name, runId })
    return jsonResponse(202, { runId })
  }

  const route = async (request: Request, url: URL, cfg: IExecutorConfig): Promise<Response> => {
    const method = request.method
    const parts = url.pathname.split('/').filter(Boolean)
    if (parts[0] !== 'v1') throw new HttpError(404, 'not_found', 'no such route')
    const [, a, b, c, d, e, f] = parts
    const body = async (): Promise<unknown> => readJson(request, cfg.maxBodyBytes)

    // GET /v1/health
    if (a === 'health' && !b && method === 'GET') return jsonResponse(200, { ok: true })
    // GET /v1/schema - the format as a JSON Schema
    if (a === 'schema' && !b && method === 'GET') {
      return jsonResponse(200, pipelineDocumentJsonSchema)
    }
    // GET /v1/capabilities - what a definition may name here
    if (a === 'capabilities' && !b && method === 'GET') {
      const r = deps.resolvers()
      return jsonResponse(200, {
        schemaVersion: PIPELINE_SCHEMA_VERSION,
        tools: r.toolNames,
        mcpServers: r.mcpServerNames,
        skills: [],
        // Names only: a secret's value never crosses the API.
        secrets: Array.isArray(r.secrets) ? r.secrets : [],
        secretsStore: true,
        // Stage 2: what starts a run besides the API, and the human step (`settings.human`).
        triggers: ['schedule', 'webhook', 'file'],
        humanStep: true,
        models: 'any model id of the executor provider',
      })
    }
    if (a === 'pipelines') {
      // GET /v1/pipelines
      if (!b && method === 'GET') return jsonResponse(200, { pipelines: await deps.catalog.list() })
      // POST /v1/pipelines - a document; saved as the next version of its name
      if (!b && method === 'POST') {
        const doc = checkDocument(await body())
        const saved = await deps.catalog.save(doc)
        if (!saved.ok) throw new HttpError(409, 'limit', saved.message)
        const warnings = unresolvedReferences(doc, deps.resolvers())
        deps.log.info('pipeline saved', { pipeline: doc.name, version: saved.version })
        return jsonResponse(201, { name: doc.name, version: saved.version, warnings })
      }
      if (!b || !NAME.test(b)) throw new HttpError(404, 'not_found', 'no such pipeline')
      // GET /v1/pipelines/:name
      if (!c && method === 'GET') {
        const p = await deps.catalog.pipeline(b)
        if (!p) throw new HttpError(404, 'not_found', 'no such pipeline')
        return jsonResponse(200, p)
      }
      if (c === 'versions' && d) {
        const latest = d === 'latest'
        const version = latest ? undefined : Number(d)
        if (!latest && (!Number.isInteger(version) || (version as number) < 1)) {
          throw new HttpError(404, 'not_found', 'no such version')
        }
        const n = latest ? await deps.catalog.latestVersion(b) : (version as number)
        const doc = n ? await deps.catalog.version(b, n) : undefined
        if (!doc || !n) throw new HttpError(404, 'not_found', 'no such version')
        // GET /v1/pipelines/:name/versions/:v
        if (!e && method === 'GET') return jsonResponse(200, { name: b, version: n, document: doc })
        // POST /v1/pipelines/:name/versions/:v/runs - { input }
        if (e === 'runs' && !f && method === 'POST') {
          const req = (await body()) as { input?: unknown } | undefined
          if (
            !req ||
            typeof req !== 'object' ||
            typeof req.input !== 'string' ||
            !req.input.trim() ||
            req.input.length > INPUT_MAX_CHARS
          ) {
            throw new HttpError(
              400,
              'invalid_input',
              `send { "input": "<the request>" } (1 to ${INPUT_MAX_CHARS} characters)`,
            )
          }
          const r = await startOrThrow({
            pipeline: b,
            version: n,
            input: req.input,
            origin: { kind: 'api' },
            runId: deps.newRunId(),
          })
          return jsonResponse(201, { run: r.run })
        }
      }
      throw new HttpError(404, 'not_found', 'no such route')
    }
    if (a === 'triggers') {
      // GET /v1/triggers
      if (!b && method === 'GET') {
        return jsonResponse(200, { triggers: (await deps.triggers.list()).map(triggerView) })
      }
      // POST /v1/triggers - { name, kind, pipeline, version?, cron?, input? }
      if (!b && method === 'POST') {
        const init = triggerInit(await body())
        const latest = await deps.catalog.latestVersion(init.pipeline)
        if (!latest) throw new HttpError(404, 'not_found', 'no such pipeline')
        const doc = await deps.catalog.version(
          init.pipeline,
          init.version === 'latest' ? latest : init.version,
        )
        if (!doc) throw new HttpError(404, 'not_found', 'no such version')
        const made = await deps.triggers.create(init, limitsOf(cfg))
        if (!made.ok) {
          throw new HttpError(
            made.error === 'exists' || made.error === 'limit' ? 409 : 400,
            made.error,
            made.message,
          )
        }
        // What would refuse its runs now (they are refused, and recorded, when it fires).
        const problem = deps.runProblem?.(doc)
        const warnings = [
          ...unresolvedReferences(doc, deps.resolvers()),
          ...(problem ? [{ path: '', code: 'unresolved_reference', message: problem }] : []),
        ]
        deps.log.info('trigger added', { trigger: init.name, kind: init.kind })
        return jsonResponse(201, { trigger: triggerView(made.value), warnings })
      }
      if (!b || !TRIGGER_NAME.test(b)) throw new HttpError(404, 'not_found', 'no such trigger')
      // GET /v1/triggers/:name - with its last fires
      if (!c && method === 'GET') {
        const t = await deps.triggers.get(b)
        if (!t) throw new HttpError(404, 'not_found', 'no such trigger')
        return jsonResponse(200, { trigger: { ...triggerView(t), fires: t.fires } })
      }
      // DELETE /v1/triggers/:name
      if (!c && method === 'DELETE') {
        if (!(await deps.triggers.remove(b)))
          throw new HttpError(404, 'not_found', 'no such trigger')
        deps.log.info('trigger removed', { trigger: b })
        return jsonResponse(200, { removed: b })
      }
      // POST /v1/triggers/:name/pause | resume
      if ((c === 'pause' || c === 'resume') && !d && method === 'POST') {
        const r = await deps.triggers.setPaused(b, c === 'pause')
        if (!r.ok) throw new HttpError(404, r.error, r.message)
        return jsonResponse(200, { trigger: triggerView(r.value) })
      }
      throw new HttpError(404, 'not_found', 'no such route')
    }
    // GET /v1/waiting - the runs with a human step waiting for an answer
    if (a === 'waiting' && !b && method === 'GET') {
      return jsonResponse(200, {
        runs: await deps.catalog.runs({ waiting: true, limit: cfg.maxRunsListed }),
      })
    }
    if (a === 'runs') {
      // GET /v1/runs?pipeline=&limit=
      if (!b && method === 'GET') {
        const pipeline = url.searchParams.get('pipeline') ?? undefined
        if (pipeline !== undefined && !NAME.test(pipeline)) {
          throw new HttpError(400, 'invalid_query', 'pipeline: a pipeline name')
        }
        const limit = Math.min(
          cfg.maxRunsListed,
          Math.max(1, Number(url.searchParams.get('limit') ?? cfg.maxRunsListed) || 1),
        )
        return jsonResponse(200, {
          runs: await deps.catalog.runs({ ...(pipeline ? { pipeline } : {}), limit }),
        })
      }
      if (!b || !RUN_ID.test(b)) throw new HttpError(404, 'not_found', 'no such run')
      const run = deps.run(b)
      // GET /v1/runs/:id
      if (!c && method === 'GET') {
        const view = await run.view()
        if (!view) throw new HttpError(404, 'not_found', 'no such run')
        return jsonResponse(200, view)
      }
      // GET /v1/runs/:id/events (SSE; Last-Event-ID or ?after=)
      if (c === 'events' && !d && method === 'GET') return run.stream(request)
      // POST /v1/runs/:id/cancel
      if (c === 'cancel' && !d && method === 'POST') {
        const r = await run.cancel()
        if (!r.ok) throw new HttpError(refusalStatus(r), r.error, r.message)
        await index(r.value)
        // A human step waits on an event, not a poll: wake it to see the cancel.
        await wakeAll(b)
        deps.log.info('run cancel', { runId: b })
        return jsonResponse(202, { run: r.value })
      }
      // POST /v1/runs/:id/nodes/:node/retry
      if (c === 'nodes' && d && NODE.test(d) && e === 'retry' && !f && method === 'POST') {
        const r = await run.retry(d)
        if (!r.ok) throw new HttpError(refusalStatus(r), r.error, r.message)
        const s = await starter.startAttempt(b, r.value.attempt)
        if (!s.ok) throw new HttpError(s.status, s.code, s.message)
        await index(r.value)
        deps.log.info('run retry', { runId: b, node: d, attempt: r.value.attempt })
        return jsonResponse(202, { run: r.value })
      }
      // POST /v1/runs/:id/nodes/:node/answer - { visit?, decision, note?, values? }: a person
      // answers a human step (the operator token, like every route here).
      if (c === 'nodes' && d && NODE.test(d) && e === 'answer' && !f && method === 'POST') {
        const req = await body()
        const view = await run.view()
        if (!view) throw new HttpError(404, 'not_found', 'no such run')
        const visitOf = (req as { visit?: unknown } | undefined)?.visit
        const h = view.human.find(
          (x) =>
            x.nodeId === d &&
            (visitOf === undefined ? x.status === 'waiting' : x.visit === visitOf),
        )
        if (!h) throw new HttpError(404, 'not_found', 'no such human step waiting')
        const checked = checkHumanAnswer(h.spec, req)
        if (!checked.ok) throw new HttpError(400, 'invalid_answer', checked.problem)
        const r = await run.humanAnswer(d, h.visit, checked.answer)
        if (!r.ok) throw new HttpError(refusalStatus(r), r.error, r.message)
        await index(r.value.run)
        const woken = await wake(b, r.value.attempt, d, h.visit)
        deps.log.info('human step answered', {
          runId: b,
          node: d,
          decision: checked.answer.decision,
        })
        return jsonResponse(202, { run: r.value.run, woken })
      }
      throw new HttpError(404, 'not_found', 'no such route')
    }
    throw new HttpError(404, 'not_found', 'no such route')
  }

  return {
    async fetch(request: Request): Promise<Response> {
      let cfg: IExecutorConfig
      try {
        cfg = deps.config()
      } catch (err) {
        deps.log.error('the executor is misconfigured', { error: errorMessage(err) })
        return jsonResponse(503, {
          error: { code: 'misconfigured', message: 'the executor is misconfigured: see its log' },
        })
      }
      const origin = request.headers.get('origin') ?? undefined
      const cors = corsHeaders(origin, cfg.corsOrigins, request.method === 'OPTIONS')
      // A copy with the CORS headers (a response from an object's stub has immutable headers).
      const withCors = (res: Response): Response => {
        const headers = new Headers(res.headers)
        for (const [k, v] of Object.entries(cors)) headers.set(k, v)
        return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
      }
      // A browser on another origin: refused outright.
      if (origin !== undefined && !cfg.corsOrigins.includes(origin)) {
        return errorResponse(new HttpError(403, 'origin', 'this origin may not call the executor'))
      }
      if (cors['access-control-allow-methods']) {
        cors['access-control-allow-methods'] = 'GET, POST, DELETE, OPTIONS'
      }
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
      // A hook: its own token, never the operator's (hooks.ts).
      const hookPath = /^\/v1\/hooks\/([^/]+)(?:\/([^/]+))?\/?$/.exec(new URL(request.url).pathname)
      if (hookPath) {
        try {
          return await hook(request, new URL(request.url), cfg, hookPath[1]!, hookPath[2])
        } catch (err) {
          if (err instanceof HttpError) return errorResponse(err)
          deps.log.error('hook failed', { error: errorMessage(err) })
          return jsonResponse(500, { error: { code: 'internal', message: 'internal error' } })
        }
      }
      if (bearerFor !== cfg.tokens) {
        bearer = createBearerCheck(cfg.tokens)
        bearerFor = cfg.tokens
      }
      if (!(await bearer!(request.headers.get('authorization') ?? undefined))) {
        return withCors(
          errorResponse(
            new HttpError(401, 'unauthorized', 'an operator token is required', {
              'www-authenticate': 'Bearer',
            }),
          ),
        )
      }
      const url = new URL(request.url)
      try {
        return withCors(await route(request, url, cfg))
      } catch (err) {
        if (err instanceof HttpError) {
          const issues = (err as { issues?: unknown }).issues
          return withCors(
            issues
              ? jsonResponse(err.status, {
                  error: { code: err.code, message: err.message, issues },
                })
              : errorResponse(err),
          )
        }
        deps.log.error('request failed', { path: url.pathname, error: errorMessage(err) })
        return withCors(
          jsonResponse(500, { error: { code: 'internal', message: 'internal error' } }),
        )
      }
    },
  }
}
