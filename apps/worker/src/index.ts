import {
  CONTACT_PATH,
  createContactHandler,
  type ContactEnv,
  type ContactHandler,
} from './contact.ts'
import { createDemoMcpServer, DEMO_MCP_PATH, type DemoMcpServer } from './demo-server.ts'
import { BUILDS_PREFIX, handleDownloads, VERSION_PATH, type BuildsBucket } from './downloads.ts'

/**
 * The Worker of agent.dudko.dev. The site is static assets (`apps/site/dist`), served by
 * Cloudflare without this script: the root `wrangler.jsonc` sends only `/mcp/*`, `/api/contact`,
 * `/api/version` and `/builds/*` here (`assets.run_worker_first`). This script serves the demo MCP
 * server at `DEMO_MCP_PATH`, the contact form's endpoint at `CONTACT_PATH`, the desktop downloads
 * at `VERSION_PATH` and `BUILDS_PREFIX` (`downloads.ts`), and hands every other path back to the
 * assets, so an unknown `/mcp/...` gets the site's own 404 page, exactly as any other unknown path
 * does.
 */

/**
 * The bindings of the Worker (`wrangler.jsonc`): the static assets, as `assets.binding`, the
 * contact form's (`ContactEnv`: the Turnstile secret, `send_email`, the rate limiter, its vars),
 * and the downloads' R2 bucket.
 */
export interface Env extends ContactEnv {
  ASSETS: { fetch: (request: Request) => Promise<Response> }
  BUILDS?: BuildsBucket
}

// Made on the first request, not at module scope: a Worker may not generate random values or
// set timers while its script is being evaluated, and what the SDK does at construction is its
// business. One per isolate; every request still gets a fresh MCP server instance.
let demo: DemoMcpServer | undefined
let contact: ContactHandler | undefined

export const handleRequest = async (request: Request, env: Env): Promise<Response> => {
  const { pathname } = new URL(request.url)
  if (pathname === DEMO_MCP_PATH) {
    demo ??= createDemoMcpServer()
    return demo.fetch(request)
  }
  if (pathname === CONTACT_PATH) {
    contact ??= createContactHandler()
    return contact.fetch(request, env)
  }
  if (pathname === VERSION_PATH || pathname.startsWith(BUILDS_PREFIX)) {
    return handleDownloads(request, env.BUILDS)
  }
  return env.ASSETS.fetch(request)
}

export default { fetch: handleRequest }
