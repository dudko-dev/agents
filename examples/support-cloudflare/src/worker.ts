// The support Worker's fetch, apart from the bindings (index.ts wires those), so the tests drive
// it in Node: the configuration checked (ours and the swarm's), a write's body checked (text only,
// guards.ts), the swarm's gateway (its visitor auth, then our admission - admission.ts), and what
// goes back cleaned (egress.ts). A misconfigured Worker answers 503 with the generic text - the
// detail is in the log.
import { corsHeaders, errorMessage, errorResponse, HttpError, type IApiConfig } from 'swarm-shared'
import { swarmConfigProblem, type ISupportConfig } from './config.ts'
import { cleanResponse, GENERIC_ERROR } from './egress.ts'
import { checkWrite, writeRouteOf } from './guards.ts'

export interface ISupportFetchDeps {
  config: () => ISupportConfig
  api: () => IApiConfig
  swarm: (request: Request) => Promise<Response>
  log: { error: (message: string, fields?: Record<string, unknown>) => void }
}

const unavailable = (): Response =>
  Response.json(
    { error: { code: 'unavailable', message: GENERIC_ERROR } },
    { status: 503, headers: { 'cache-control': 'no-store', 'retry-after': '30' } },
  )

export const supportFetch = async (request: Request, d: ISupportFetchDeps): Promise<Response> => {
  let cfg: ISupportConfig
  let api: IApiConfig
  try {
    cfg = d.config()
    api = d.api()
    const problem = swarmConfigProblem(api, cfg)
    if (problem) throw new Error(problem)
  } catch (err) {
    d.log.error('the support worker is misconfigured', { error: errorMessage(err) })
    return unavailable()
  }
  const url = new URL(request.url)
  const route = writeRouteOf(request.method, url.pathname)
  let forward = request
  if (route) {
    try {
      forward = await checkWrite(request, route, cfg.limits.messageMaxChars)
    } catch (err) {
      if (!(err instanceof HttpError)) {
        d.log.error('request check failed', { error: errorMessage(err) })
        return unavailable()
      }
      const cors = corsHeaders(
        request.headers.get('origin') ?? undefined,
        api.corsOrigins,
        false,
        true,
      )
      return errorResponse(
        new HttpError(err.status, err.code, err.message, { ...cors, ...err.headers }),
      )
    }
  }
  try {
    return await cleanResponse(await d.swarm(forward))
  } catch (err) {
    d.log.error('request failed', { path: url.pathname, error: errorMessage(err) })
    return unavailable()
  }
}
