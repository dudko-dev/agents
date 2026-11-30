import { test as base } from '@playwright/test'
import { domHelpers, shadowBoot } from './shadow.ts'

/**
 * `test` of the specs that run in both projects: the light DOM (`chromium`) and the chat inside
 * an open shadow root (`shadow`, `shadow.ts`). The option `shadow` is the project's; every page of
 * the test's context gets the page-side helpers (`window.e2eDom`), and in the `shadow` project the
 * boot that moves the chat into a shadow root.
 */
export const test = base.extend<{ shadow: boolean }>({
  shadow: [false, { option: true }],
  context: async ({ context, shadow }, use) => {
    await context.addInitScript(domHelpers)
    if (shadow) await context.addInitScript(shadowBoot)
    await use(context)
  },
})
