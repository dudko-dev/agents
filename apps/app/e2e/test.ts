import { expect, test as playwright } from '@playwright/test'
import { motionFixtures, type MotionOption } from '../../../packages/agent-web-react/e2e/still.ts'

/** The page runs still unless a spec asks for `motion` (`still.ts` of the React package). */
const base = playwright.extend<MotionOption>(motionFixtures)

/** What broke a Content-Security-Policy during a test, by whose document it was. */
export interface CspSeen {
  /**
   * Violations of the APP: in its page (the `securitypolicyviolation` events of the top
   * document), a worker or the service worker (their reports reach the test server's
   * `/__csp-reports`). A test fails when there is one.
   */
  app: () => Promise<string[]>
  /**
   * What was refused INSIDE the sandboxed HTML preview: the events and reports of a document
   * that is not the app's page - a frame, whose URL is `about:srcdoc` (the React package's shell
   * and the page it frames; the app makes no frame of its own, `tests/html-preview.test.ts`) -
   * and what the console said of it. A hostile page under test is EXPECTED to cause these: each
   * is a thing a policy refused it. They never fail a test by themselves.
   */
  preview: () => Promise<string[]>
}

const VIOLATION =
  /Content Security Policy|Refused to (load|execute|connect|compile|create|frame|apply)/i
/** The document of a `srcdoc` frame, as a report names it. */
const isFrameDocument = (url: string): boolean => /^about(:srcdoc)?$/.test(url)

/**
 * `test` for every spec: a test fails when anything of the APP broke its Content-Security-Policy
 * (there is one under the site's headers: playwright.site.config.ts). `csp` gives both lists to a
 * test that wants to look (e2e/html-preview.spec.ts).
 */
export const test = base.extend<{ csp: CspSeen; cspGuard: void }>({
  csp: async ({ page, baseURL }, use) => {
    const origin = new URL(baseURL!).origin
    // Only the site server (e2e/serve-site.mjs) answers this with JSON; `vite preview` does not.
    const site = await fetch(`${origin}/__csp-reports`, { method: 'DELETE' })
      .then((r) => r.ok && (r.headers.get('content-type') ?? '').includes('json'))
      .catch(() => false)
    const app: string[] = []
    const preview: string[] = []
    // Whose document a violation is in is the FRAME the event came from - the browser's own
    // answer, not a guess from a console line (whose source is often empty).
    await page.exposeBinding('__cspViolation', ({ frame }, text: string) => {
      ;(frame === page.mainFrame() ? app : preview).push(text)
    })
    await page.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', (e) => {
        const report = (window as unknown as { __cspViolation?: (text: string) => void })
          .__cspViolation
        report?.(
          JSON.stringify({
            document: e.documentURI,
            directive: e.effectiveDirective,
            blocked: e.blockedURI,
            source: e.sourceFile,
          }),
        )
      })
    })
    const consoleSaid: string[] = []
    page.on('console', (m) => {
      if (VIOLATION.test(m.text())) consoleSaid.push(m.text())
    })
    const reports = async (ofFrames: boolean): Promise<string[]> => {
      if (!site) return []
      const list = (await (await fetch(`${origin}/__csp-reports`)).json()) as Record<
        string,
        unknown
      >[]
      return list
        .filter(
          (r) => isFrameDocument(String(r['document-uri'] ?? r.documentURL ?? '')) === ofFrames,
        )
        .map((r) => JSON.stringify(r))
    }
    await use({
      app: async () => [...app, ...(await reports(false))],
      // The console's lines are the preview's only when the app has none of its own.
      preview: async () => [...preview, ...(await reports(true)), ...consoleSaid],
    })
  },
  cspGuard: [
    async ({ csp }, use) => {
      await use()
      expect(await csp.app(), 'CSP violations of the app').toEqual([])
    },
    { auto: true },
  ],
})

export { expect }
