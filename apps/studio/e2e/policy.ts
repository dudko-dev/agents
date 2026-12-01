import type { Page } from '@playwright/test'

/**
 * Every Content-Security-Policy violation of the page, as the browser reports it to the page
 * (`securitypolicyviolation`) - also one a library caught and hid, such as a probe for `eval` in a
 * try block that writes nothing useful to the console. Install before the first `goto`.
 */
export const recordViolations = async (page: Page): Promise<() => Promise<string[]>> => {
  await page.addInitScript(() => {
    const seen: string[] = []
    ;(window as unknown as { __violations: string[] }).__violations = seen
    document.addEventListener('securitypolicyviolation', (e) =>
      seen.push(`${e.effectiveDirective} ${e.blockedURI} ${e.sourceFile}:${e.lineNumber}`),
    )
  })
  return () =>
    page.evaluate(() => (window as unknown as { __violations?: string[] }).__violations ?? [])
}
