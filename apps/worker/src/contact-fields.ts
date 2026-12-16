// What the contact form offers and its endpoint accepts: the path, the limits, the products and
// kinds (fixed slugs), the honeypot's name and Turnstile's action. No runtime dependency: the
// site's page (apps/site/src/pages/contact.astro, `worker/contact`) builds its form from these,
// so it offers exactly what src/contact.ts checks.

export const CONTACT_PATH = '/api/contact'

export const CONTACT_LIMITS = {
  /** The whole request body: a 5000-character message in UTF-8 (up to 4 bytes each) and the rest. */
  requestBytes: 32 * 1024,
  name: 100,
  email: 254,
  message: 5000,
  token: 2048,
  /** What of the visitor's user agent goes into the e-mail. */
  userAgent: 300,
} as const

/**
 * What the message is about: a fixed slug each, which tags the e-mail's Subject
 * (`[agent.dudko.dev][app-ios] ...`), its `X-Contact-Product` header and (with plus addressing)
 * its recipient - so the inbox can be filtered by product. The site's form offers this list
 * (apps/site/tests/contact.test.ts checks the built page against it).
 */
export const CONTACT_PRODUCTS = {
  'app-ios': 'AI Agent app on iPhone / iPad',
  'app-macos': 'AI Agent app on macOS',
  'app-android': 'AI Agent app on Android',
  'app-desktop': 'AI Agent app on Windows / Linux',
  'web-app': 'Agent web app (agent.dudko.dev/app)',
  chrome: 'Chrome extension',
  vscode: 'VS Code extension',
  studio: 'Pipeline Studio',
  packages: 'Packages / SDK (npm, pub.dev, crates)',
  site: 'The website',
  other: 'Other',
} as const

/** What kind of message it is (optional): a slug each, in `X-Contact-Kind` and the Subject. */
export const CONTACT_KINDS = {
  question: 'Question',
  bug: 'Bug',
  feature: 'Feature request',
  privacy: 'Privacy request',
  other: 'Other',
} as const

export type ContactProduct = keyof typeof CONTACT_PRODUCTS
export type ContactKind = keyof typeof CONTACT_KINDS

/** The honeypot: a field no person sees or fills (the page hides it). */
export const CONTACT_HONEYPOT = 'website'

/** The action the page's widget is rendered with; a token made for another action is refused. */
export const TURNSTILE_ACTION = 'contact'
