import { test as base } from '@playwright/test'
import { motionFixtures, type MotionOption } from '../../../packages/agent-web-react/e2e/still.ts'

export * from '@playwright/test'

/** `test` of every spec here: the page runs still unless a spec asks for `motion` (`../../../packages/agent-web-react/e2e/still.ts`). */
export const test = base.extend<MotionOption>(motionFixtures)
