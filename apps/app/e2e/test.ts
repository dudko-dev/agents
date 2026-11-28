import { expect, test as base } from '@playwright/test'

/**
 * `test` for every spec: under the site's headers (playwright.site.config.ts), a test fails when
 * anything broke the Content-Security-Policy - the page (seen in its console) or a worker or the
 * service worker (their reports reach the test server's `/__csp-reports`).
 */
export const test = base.extend<{ cspGuard: void }>({
  cspGuard: [
    async ({ page, baseURL }, use) => {
      const origin = new URL(baseURL!).origin
      // Only the site server (e2e/serve-site.mjs) answers this with JSON; `vite preview` does not.
      const site = await fetch(`${origin}/__csp-reports`, { method: 'DELETE' })
        .then((r) => r.ok && (r.headers.get('content-type') ?? '').includes('json'))
        .catch(() => false)
      const seen: string[] = []
      page.on('console', (m) => {
        if (
          /Content Security Policy|Refused to (load|execute|connect|compile|create|frame|apply)/i.test(
            m.text(),
          )
        )
          seen.push(m.text())
      })
      await use()
      if (!site) return
      const reports = (await (await fetch(`${origin}/__csp-reports`)).json()) as unknown[]
      expect([...seen, ...reports.map((r) => JSON.stringify(r))], 'CSP violations').toEqual([])
    },
    { auto: true },
  ],
})

export { expect }
