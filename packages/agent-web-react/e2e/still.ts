import type {
  BrowserContext,
  Fixtures,
  PlaywrightTestArgs,
  PlaywrightTestOptions,
  PlaywrightWorkerArgs,
  PlaywrightWorkerOptions,
} from '@playwright/test'

/**
 * Browser tests run STILL: every animation and transition of the page - in its document and in
 * every shadow root - takes no time. A test then reads the page as it ends up, never half-way
 * through a fade, a slide or a scale (a target 39.9999 px tall, a drawer measured while it moves,
 * the copy of a card that is folding away). What moves, and how, is tested by the specs written
 * for it, which turn this off with `test.use({ motion: true })`.
 *
 * Shared by every Playwright project of the repository (the React package's, the element's, the
 * bindings', the app's, the Studio's, the site's): their `e2e/test.ts` extend `@playwright/test`
 * with {@link motionFixtures}. Type-only imports here: the file is imported across packages, and
 * a second runtime copy of `@playwright/test` is refused.
 */
export interface MotionOption {
  /** Let the page animate (the specs that test motion). Off: everything settles at once. */
  motion: boolean
}

/** The init script: zero durations through `!important` rules, adopted by every root. */
export const stillMotion = (): void => {
  const css =
    '*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;' +
    'transition-duration:0s!important;transition-delay:0s!important;scroll-behavior:auto!important}'
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(css)
  const withSheet = (sheets: readonly CSSStyleSheet[]): CSSStyleSheet[] =>
    sheets.includes(sheet) ? [...sheets] : [...sheets, sheet]
  document.adoptedStyleSheets = withSheet(document.adoptedStyleSheets)
  // A shadow root gets it when it is made, and keeps it when its own sheets are set.
  const attach = Element.prototype.attachShadow
  Element.prototype.attachShadow = function (this: Element, init: ShadowRootInit) {
    const root = attach.call(this, init)
    root.adoptedStyleSheets = withSheet(root.adoptedStyleSheets)
    return root
  }
  for (const proto of [ShadowRoot.prototype, Document.prototype]) {
    const own = Object.getOwnPropertyDescriptor(proto, 'adoptedStyleSheets')
    if (!own?.set || !own.get) continue
    const { get, set } = own
    Object.defineProperty(proto, 'adoptedStyleSheets', {
      configurable: true,
      enumerable: own.enumerable,
      get() {
        return get.call(this)
      },
      set(value: CSSStyleSheet[]) {
        set.call(this, withSheet(value))
      },
    })
  }
}

/** Puts {@link stillMotion} into a context (for a test that makes its own). */
export const stillContext = async (context: BrowserContext): Promise<void> => {
  await context.addInitScript(stillMotion)
}

/** The `motion` option and the still context, to `extend` a `test` with. */
export const motionFixtures: Fixtures<
  MotionOption,
  object,
  PlaywrightTestArgs & PlaywrightTestOptions,
  PlaywrightWorkerArgs & PlaywrightWorkerOptions
> = {
  motion: [false, { option: true }],
  context: async ({ context, motion }, use) => {
    if (!motion) await stillContext(context)
    await use(context)
  },
}
