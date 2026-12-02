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
import { runDefinitionOf } from './secrets.ts'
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
import type { IRunInit, IRunRecord, IRunView, Result } from './run.ts'

export interface ICatalogPort {
  save(
    doc: PipelineDocument,
  ): Promise<{ ok: true; version: number; created: boolean } | { ok: false; message: string }>
  list(): Promise<IPipelineSummary[]>
  pipeline(name: string): Promise<(IPipelineSummary & { versions: IVersionSummary[] }) | undefined>
  version(name: string, version: number): Promise<PipelineDocument | undefined>
  indexRun(run: IRunRecord): Promise<void>
  runs(o: { pipeline?: string; limit: number }): Promise<IRunSummary[]>
}

export interface IRunApiPort {
  create(init: IRunInit): Promise<Result<IRunRecord>>
  view(): Promise<IRunView | undefined>
  cancel(): Promise<Result<IRunRecord>>
  retry(nodeId: string): Promise<Result<IRunRecord>>
  // The attempt's Workflow did not start: the run ends failed (a retry: failed again at its node).
  startFailed(attempt: number, error: string): Promise<Result<IRunRecord>>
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

  // The run index is the catalog's copy for listings: best effort (the run's object tells it again
  // on its next change), never a reason to leave a run that was made without its worker.
  const index = async (run: IRunRecord): Promise<void> => {
    try {
      await deps.catalog.indexRun(run)
    } catch (err) {
      deps.log.warn('run index failed', { runId: run.runId, error: errorMessage(err) })
    }
  }

  // Start an attempt's Workflow. When that fails, the run's object is told in the same breath
  // (`startFailed`: a new run ends failed, a retry is failed again at its node) - a run no worker
  // took never stays queued - and the caller gets a 503. The cause goes to the log only.
  const start = async (runId: string, attempt: number): Promise<void> => {
    try {
      await deps.startAttempt(runId, attempt)
    } catch (err) {
      deps.log.error('run start failed', { runId, attempt, error: errorMessage(err) })
      const r = await deps.run(runId).startFailed(attempt, 'the run could not be started')
      if (r.ok) await index(r.value)
      throw new HttpError(
        503,
        'start_failed',
        'the run could not be started: it is marked failed (try again)',
      )
    }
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
        const n = latest ? (await deps.catalog.pipeline(b))?.latestVersion : (version as number)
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
          const unresolved = unresolvedReferences(doc, deps.resolvers())
          if (unresolved.length) {
            throw invalid(
              'unresolved_reference',
              'the definition names what this executor cannot resolve',
              unresolved,
            )
          }
          const problem = deps.runProblem?.(doc)
          if (problem) throw new HttpError(422, 'unsupported', problem)
          const runId = deps.newRunId()
          const created = await deps.run(runId).create({
            runId,
            pipeline: b,
            version: n,
            input: req.input,
            definition: runDefinitionOf(doc),
          })
          if (!created.ok) throw new HttpError(409, created.error, created.message)
          await start(runId, 1)
          await index(created.value)
          deps.log.info('run started', { runId, pipeline: b, version: n })
          return jsonResponse(201, { run: created.value })
        }
      }
      throw new HttpError(404, 'not_found', 'no such route')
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
        deps.log.info('run cancel', { runId: b })
        return jsonResponse(202, { run: r.value })
      }
      // POST /v1/runs/:id/nodes/:node/retry
      if (c === 'nodes' && d && NODE.test(d) && e === 'retry' && !f && method === 'POST') {
        const r = await run.retry(d)
        if (!r.ok) throw new HttpError(refusalStatus(r), r.error, r.message)
        await start(b, r.value.attempt)
        await index(r.value)
        deps.log.info('run retry', { runId: b, node: d, attempt: r.value.attempt })
        return jsonResponse(202, { run: r.value })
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
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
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
