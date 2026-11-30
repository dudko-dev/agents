// What the specs share: Turnstile's widget stubbed in the page (a fresh token each time, as the
// real one; siteverify is the scripted server's), asking through the element's composer, the
// scripted server's records.
import { expect, type Page } from '@playwright/test'

export const ORIGIN = 'http://localhost:8791'
export const SCRIPTED = 'http://127.0.0.1:8792'

const TURNSTILE_STUB = `window.turnstile = {
  render(el, o) {
    this._issue = () => setTimeout(() => o.callback('e2e.' + crypto.randomUUID()), 20)
    this._issue()
    return 'w1'
  },
  reset() { this._issue && this._issue() },
}`

export const openChat = async (page: Page): Promise<void> => {
  await page.route('https://challenges.cloudflare.com/**', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: TURNSTILE_STUB }),
  )
  await page.goto('/')
  await expect(page.locator('dd-agent-chat textarea')).toBeVisible()
}

export const ask = async (page: Page, text: string): Promise<void> => {
  const box = page.locator('dd-agent-chat textarea')
  await box.fill(text)
  await box.press('Enter')
}

export const sessionOf = async (page: Page): Promise<string> => {
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('agent-support'))).toBeTruthy()
  return (await page.evaluate(() => sessionStorage.getItem('agent-support')))!
}

export const emails = async (): Promise<string[]> =>
  (await (await fetch(`${SCRIPTED}/emails`)).json()) as string[]

export const scriptedLog = async (): Promise<{
  messages: { system: string; user: string }[]
  verified: number
}> => (await (await fetch(`${SCRIPTED}/log`)).json()) as never

export const decodeEmailBody = (raw: string): string => {
  const body = raw.replace(/\r\n/g, '\n').split('\n\n').slice(1).join('').replace(/\s/g, '')
  return Buffer.from(body, 'base64').toString('utf8')
}
