import type { McpAppSandboxOptions } from '@dudko.dev/agent-web-react'

/**
 * Where a server's app (MCP Apps) runs: the sandbox page of `apps/app-sandbox`, a Worker of its
 * own on workers.dev - another origin AND another site than agent.dudko.dev (workers.dev is a
 * public suffix: nothing an app sets reaches dudko.dev). It lets `https://agent.dudko.dev` frame it
 * (its `ALLOWED_HOST_ORIGINS`). One address, everywhere: the CSP of `/app/*` allows exactly this
 * origin in `frame-src` and nothing else (`tests/mcp.test.ts`); the browser tests answer it with
 * the same page (`e2e/mcp-apps.spec.ts`), so what is tested is what is shipped.
 *
 * Should the page not answer, the frame falls back to the package's opaque frame - whose
 * document inherits this app's `script-src 'self'`: the app does not run there, and the frame
 * says why. Nothing is loosened for it.
 */
export const APP_SANDBOX_ORIGIN = 'https://agent-demo-apps.dudko.workers.dev'

export const APP_SANDBOX: McpAppSandboxOptions = Object.freeze({
  url: `${APP_SANDBOX_ORIGIN}/sandbox/v1`,
  timeoutMs: 8000,
})
