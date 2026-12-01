import { test as playwright } from '@playwright/test'
import { domHelpers, shadowBoot } from './shadow.ts'
import { motionFixtures, type MotionOption } from './still.ts'

export * from '@playwright/test'

/** The page runs still unless a spec asks for `motion` (`still.ts`). */
const base = playwright.extend<MotionOption>(motionFixtures)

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
