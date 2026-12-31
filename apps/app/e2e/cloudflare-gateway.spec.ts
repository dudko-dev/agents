import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { discPng } from '../tests/helpers/files.ts'
import { expect, test } from './test.ts'
import { gatewayModels } from './gateway-models.ts'
import {
  ACCESS_ID,
  ACCESS_SECRET,
  GATEWAY_TOKEN,
  startGateway,
  type Gateway,
  type GatewayChat,
  type GatewayReply,
} from './gateway-server.ts'
import { fixture, sidewaysScroll } from './providers.ts'
import { workspacePaths } from './saved.ts'

/**
 * "Cloudflare AI Gateway" in the BUILT app, on a REAL scripted gateway on loopback
 * (`e2e/gateway-server.ts`), on another port than the app so CORS applies: chat on `/compat`,
 * pictures, read aloud and voice messages on `/workers-ai`, the headers on every request and to
 * no other host. `GATEWAY_SHOTS=<dir>` writes the renders (phone 390 and desktop, dark).
 */

const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium'
test.use({
  launchOptions: {
    ...(existsSync(PREINSTALLED_CHROMIUM) ? { executablePath: PREINSTALLED_CHROMIUM } : {}),
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  },
  permissions: ['microphone'],
})

const LISTED: string[] = fixture('gateway-models.json').data.map((m: { id: string }) => m.id)
const FLUX = '@cf/black-forest-labs/flux-1-schnell'
const HEARD = 'Draw me nothing, just say hello.'

/** Twelve silent MP3 frames (MPEG-1 layer III, 128 kbit/s, 44.1 kHz: 417 bytes each). */
const SILENT_MP3 = Buffer.concat(
  Array.from({ length: 12 }, () => {
    const frame = Buffer.alloc(417)
    frame.set([0xff, 0xfb, 0x90, 0x64])
    return frame
  }),
)

/** The native mode's replies: a one-step plan; the executor calls `generate_image` for a picture. */
const script = (call: GatewayChat): GatewayReply => {
  if (call.stage === 'planner')
    return {
      text: JSON.stringify({ thought: 'On it.', steps: [{ description: 'Do what was asked' }] }),
    }
  if (call.stage === 'replanner')
    return { text: JSON.stringify({ decision: 'finish', reason: 'Done.' }) }
  if (call.stage === 'executor')
    return /a fox/.test(call.user) && call.toolResults.length === 0
      ? { call: { name: 'generate_image', args: { prompt: 'An orange fox' } } }
      : { text: 'Done.' }
  if (call.stage === 'synthesizer')
    return { text: /\/media\/image-/.test(call.user) ? 'Here is your fox.' : 'Hello there.' }
  return { text: 'Fox' }
}

let gateway: Gateway | undefined
test.afterEach(async () => {
  await gateway?.close()
  gateway = undefined
})

/** Every request the page makes to a host that is neither the app nor the gateway. */
const watchHosts = (page: Page, allowed: () => string[]) => {
  const elsewhere: string[] = []
  page.on('request', (r) => {
    const url = new URL(r.url())
    if (url.protocol === 'data:' || url.protocol === 'blob:') return
    if (!allowed().includes(url.origin)) elsewhere.push(r.url())
  })
  return elsewhere
}

const open = async (page: Page, baseURL: string, models: readonly string[] = LISTED) => {
  const appOrigin = new URL(baseURL).origin
  const g = await startGateway({ models, script, heard: HEARD })
  gateway = g
  g.picture = discPng(64)
  g.audio = SILENT_MP3
  const elsewhere = watchHosts(page, () => [appOrigin, new URL(g.url).origin])
  await page.goto('./')
  return { g, elsewhere }
}

const field = (page: Page, label: string) => page.getByLabel(label, { exact: true })
const fill = async (
  page: Page,
  g: Gateway,
  options: { token?: boolean; imageModel?: string } = {},
) => {
  await page.getByRole('button', { name: /^Cloudflare AI Gateway/ }).click()
  await field(page, 'Gateway address').fill(`${g.url}/compat`)
  if (options.token) await field(page, 'Gateway token (optional)').fill(GATEWAY_TOKEN)
  await field(page, 'Cloudflare Access: Client ID (optional)').fill(ACCESS_ID)
  await field(page, 'Cloudflare Access: Client Secret (optional)').fill(ACCESS_SECRET)
  if (options.imageModel) await field(page, 'Picture model (optional)').fill(options.imageModel)
}
const submit = (page: Page) => page.getByRole('button', { name: 'Connect', exact: true }).click()

const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}
const answer = (page: Page) => page.locator('.awr-msg--assistant').last()
const bubble = (page: Page) => answer(page).locator('.awr-msg__bubble')
const picture = (page: Page) => page.locator('.awr-msg--assistant img.awr-media__img').last()
const openSettings = async (page: Page, tab: 'Images' | 'Voice') => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: tab }).click()
}
const toChat = (page: Page) => page.getByRole('button', { name: 'Back to the chat' }).click()

const natives = (g: Gateway) =>
  g.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/workers-ai/'))

/** Every request but a preflight carries the gateway's headers, and never `Authorization`. */
const expectHeaders = (g: Gateway, token: boolean) => {
  const sent = g.requests.filter((r) => r.method !== 'OPTIONS')
  expect(sent.length).toBeGreaterThan(0)
  for (const r of sent) {
    expect(r.headers['cf-access-client-id'], r.path).toBe(ACCESS_ID)
    expect(r.headers['cf-access-client-secret'], r.path).toBe(ACCESS_SECRET)
    expect(r.headers['cf-aig-authorization'], r.path).toBe(
      token ? `Bearer ${GATEWAY_TOKEN}` : undefined,
    )
    expect(r.headers.authorization, r.path).toBeUndefined()
  }
  // The native route is asked for no header a gateway behind Access does not allow.
  const allowed = [
    'content-type',
    'cf-access-client-id',
    'cf-access-client-secret',
    ...(token ? ['cf-aig-authorization'] : []),
  ]
  for (const r of g.requests.filter(
    (x) => x.method === 'OPTIONS' && x.path.startsWith('/workers-ai/'),
  ))
    for (const name of String(r.headers['access-control-request-headers']).split(','))
      expect(allowed, r.path).toContain(name.trim())
}

const shots = process.env.GATEWAY_SHOTS
const shoot = async (page: Page, name: string) => {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  const before = page.viewportSize()!
  await page.emulateMedia({ colorScheme: 'dark' })
  for (const [suffix, width, height] of [
    ['phone', 390, 844],
    ['desktop', 1280, 900],
  ] as const) {
    await page.setViewportSize({ width, height })
    expect(await sidewaysScroll(page), `${name} ${suffix}`).toBe(0)
    await page.screenshot({ path: join(shots, `${name}-${suffix}.png`), fullPage: true })
  }
  await page.setViewportSize(before)
  await page.emulateMedia({ colorScheme: null })
}

test('a long list: chosen first; then a picture is made through the Workers AI route, the headers to the gateway only', async ({
  page,
  baseURL,
}) => {
  const { g, elsewhere } = await open(page, baseURL!, [...LISTED, ...gatewayModels()])
  // The picture as FLUX.1 schnell answers: a JPEG, in base64 inside JSON.
  g.picture = Buffer.from(
    await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 64
      const draw = canvas.getContext('2d')!
      draw.fillStyle = '#f97316'
      draw.fillRect(8, 8, 48, 48)
      return canvas.toDataURL('image/jpeg').split(',')[1]
    }),
    'base64',
  )

  await fill(page, g, { token: true })
  // Where a browser can reach a gateway, said on the form; no list of headers to type.
  await expect(page.getByTestId('gateway-help')).toContainText(new URL(baseURL!).origin)
  await expect(page.getByTestId('gateway-help')).toContainText('gateway.ai.cloudflare.com')
  await expect(page.getByRole('button', { name: 'Add a header' })).toHaveCount(0)
  // The secrets are hidden as a key is, each with its "Show".
  for (const label of [
    'Gateway token (optional)',
    'Cloudflare Access: Client ID (optional)',
    'Cloudflare Access: Client Secret (optional)',
  ])
    await expect(field(page, label)).toHaveAttribute('type', 'password')
  await expect(page.getByRole('button', { name: 'Show' })).toHaveCount(3)
  await shoot(page, 'connect')

  // One half of the Access pair is said, and nothing is sent.
  await field(page, 'Cloudflare Access: Client Secret (optional)').fill('')
  await submit(page)
  await expect(page.getByRole('alert')).toContainText(
    'Cloudflare Access needs both the Client ID and the Client Secret.',
  )
  expect(g.requests).toHaveLength(0)
  await field(page, 'Cloudflare Access: Client Secret (optional)').fill(ACCESS_SECRET)

  await page.getByRole('button', { name: 'Test connection' }).click()
  await expect(page.getByTestId('tested-images')).toContainText(`workers-ai/${FLUX}`)
  await submit(page)

  // Thousands of ids, most of them nothing the gateway serves: the person chooses, as on a server.
  const card = page.getByTestId('models-in-use')
  await expect(card).toContainText('Cloudflare AI Gateway lists 3,732 models.')
  await card.getByRole('button', { name: 'Choose models' }).click()
  await page.getByRole('switch', { name: 'Use every model of anthropic', exact: true }).check()
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await toChat(page)
  await expect(page.getByTestId('choose-models')).toHaveCount(0)

  await send(page, 'Make me a picture of a fox')
  await expect(bubble(page)).toHaveText('Here is your fox.')
  await expect
    .poll(() => picture(page).evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBe(64)
  await expect
    .poll(() => workspacePaths(page))
    .toEqual([expect.stringMatching(/^\/media\/image-[0-9a-f]+\.jpe?g$/)])
  await shoot(page, 'chat-picture')

  // The request: the native route, the `@` and slashes as they are, FLUX.1 schnell's body.
  expect(natives(g).map((r) => r.path)).toEqual([`/workers-ai/${FLUX}`])
  expect(JSON.parse(natives(g)[0].body)).toEqual({ prompt: 'An orange fox', steps: 4 })
  expect(g.requests.filter((r) => r.path.includes('/images/'))).toHaveLength(0)
  // The chat: the chosen models on `/compat`, with the output cap a Workers AI model needs.
  expect(g.chats.length).toBeGreaterThan(0)
  for (const c of g.chats) expect(c.model).toMatch(/^anthropic\//)
  expectHeaders(g, true)
  expect(elsewhere).toEqual([])

  // Settings → Images: the gateway makes them, and says who bills it.
  await openSettings(page, 'Images')
  await expect(page.getByTestId('image-provider')).toHaveValue('cloudflare-gateway')
  await expect(page.getByTestId('image-lead')).toContainText('Cloudflare bills it')
})

test('read aloud through Aura and a voice message through Whisper; no token needed', async ({
  page,
  baseURL,
}) => {
  const { g, elsewhere } = await open(page, baseURL!)
  await fill(page, g)
  await submit(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()

  // A voice message: recorded, sent as base64 inside JSON, read before planning.
  await page.getByRole('button', { name: 'Record a voice message' }).click()
  await expect(page.getByRole('button', { name: 'Attach the recording' })).toBeEnabled()
  await page.waitForTimeout(1200)
  await page.getByRole('button', { name: 'Attach the recording' }).click()
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(bubble(page)).toHaveText('Hello there.')
  const heard = natives(g).filter((r) => r.path.endsWith('whisper-large-v3-turbo'))
  expect(heard).toHaveLength(1)
  expect(heard[0].headers['content-type']).toBe('application/json')
  const body = JSON.parse(heard[0].body) as { audio: string }
  expect(Object.keys(body)).toEqual(['audio'])
  // Chrome records WebM: its first bytes.
  expect(Buffer.from(body.audio, 'base64').subarray(0, 4).toString('hex')).toBe('1a45dfa3')
  expect(g.chats.find((c) => c.stage === 'planner')?.user).toContain(HEARD)

  // Read aloud: chosen in Settings; the gateway's voices are the models' own.
  await openSettings(page, 'Voice')
  await page.getByTestId('tts-provider').selectOption('cloudflare-gateway')
  await expect(page.getByTestId('tts-sends')).toContainText('through your Cloudflare AI Gateway')
  await expect(page.getByTestId('tts-voice')).toHaveCount(0)
  await expect(page.getByTestId('stt-sends')).toContainText('through your Cloudflare AI Gateway')
  // Dictation's choice names the gateway as the person's: it has no key of a provider.
  await expect(
    page.getByTestId('dictation-engine').getByRole('radio', { name: 'Your Cloudflare AI Gateway' }),
  ).toBeChecked()
  await toChat(page)
  await answer(page).getByRole('button', { name: 'Listen' }).click()
  await expect
    .poll(() => natives(g).filter((r) => r.path.includes('aura')).length)
    .toBeGreaterThan(0)
  await expect(answer(page).getByRole('button', { name: 'Listen' })).toBeVisible()
  await expect(answer(page).locator('.awr-readaloud__error')).toHaveCount(0)
  const read = natives(g).find((r) => r.path.includes('aura'))!
  expect(read.path).toBe('/workers-ai/@cf/deepgram/aura-2-en')
  expect(JSON.parse(read.body)).toEqual({ text: 'Hello there.' })
  expectHeaders(g, false)
  expect(elsewhere).toEqual([])
})

test('a typed picture model that answers the picture itself; a 410 is said in the gateway’s own words', async ({
  page,
  baseURL,
}) => {
  const { g } = await open(page, baseURL!)
  await fill(page, g, { imageModel: '@cf/leonardo/phoenix-1.0' })
  await submit(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()

  await send(page, 'Make me a picture of a fox')
  await expect(bubble(page)).toHaveText('Here is your fox.')
  await expect
    .poll(() => picture(page).evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBe(64)
  expect(natives(g).map((r) => r.path)).toEqual(['/workers-ai/@cf/leonardo/phoenix-1.0'])
  expect(JSON.parse(natives(g)[0].body)).toEqual({ prompt: 'An orange fox' })

  g.deprecated.add('@cf/deepgram/aura-2-en')
  await openSettings(page, 'Voice')
  await page.getByTestId('tts-provider').selectOption('cloudflare-gateway')
  await toChat(page)
  await answer(page).getByRole('button', { name: 'Listen' }).click()
  await expect(answer(page).locator('.awr-readaloud__error')).toContainText(
    'Cloudflare AI Gateway answered with an error (410): “AiError: Model has been deprecated: @cf/deepgram/aura-2-en”',
  )
})

/** A gateway of Workers AI models only, with two ids the route does not know (no `@`). */
const WORKERS = [
  'workers-ai/@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  'workers-ai/@cf/openai/gpt-oss-120b',
  'workers-ai/@cf/meta/llama-3.1-8b-instruct-fp8',
  'workers-ai/@cf/qwen/qwen3-30b-a3b-fp8',
  'workers-ai/llama-3.1-8b-instruct',
  'workers-ai/llama-3-8b-instruct',
]
const roleModel = (page: Page, tier: 'smart' | 'medium') =>
  page.locator(`.tier[data-tier="${tier}"] .tier__model`)
/** Settings → Models → the "In use" card's Models: the roles, each with its chooser. */
const openRoles = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Models' }).click()
  await page.getByRole('button', { name: 'Models', exact: true }).first().click()
}
/** The models the chat route was asked for, in order. */
const askedModels = (g: Gateway) =>
  g.requests
    .filter((r) => r.method === 'POST' && r.path === '/compat/chat/completions')
    .map((r) => (JSON.parse(r.body) as { model: string }).model)

test('a retired model Automatic picked is left for the next one: the run goes on, Settings shows it', async ({
  page,
  baseURL,
}) => {
  const { g } = await open(page, baseURL!, WORKERS)
  await fill(page, g)
  await submit(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()

  await openRoles(page)
  const first = await roleModel(page, 'medium').innerText()
  expect(first).not.toBe(await roleModel(page, 'smart').innerText())
  // The ids without the `@` are in no list: the route has no such model.
  const offered = await page
    .locator('.tier[data-tier="smart"] .tier__pick option')
    .allTextContents()
  expect(offered.join('\n')).toContain('workers-ai/@cf/')
  expect(offered.join('\n')).not.toMatch(/workers-ai\/(?!@)/)
  await toChat(page)

  // Balanced's model is retired, as the gateway says it: 410, code 5028.
  g.deprecated.add(first.replace('workers-ai/', ''))
  await send(page, 'Say hello')
  await expect(bubble(page)).toHaveText('Hello there.')
  await expect(page.locator('.unavailable')).toHaveCount(0)
  await expect(answer(page)).not.toContainText('hand-over')
  // Asked once, refused, and the same call went to the next pick.
  expect(askedModels(g).filter((m) => m === first)).toHaveLength(1)
  const at = askedModels(g).indexOf(first)
  expect(askedModels(g)[at + 1]).not.toBe(first)

  await openRoles(page)
  await expect(roleModel(page, 'medium')).not.toHaveText(first)
  const second = await roleModel(page, 'medium').innerText()
  // Kept on the device: after a reload the retired one is not picked, and not asked again.
  await page.reload()
  await openRoles(page)
  await expect(roleModel(page, 'medium')).toHaveText(second)
  await toChat(page)
  const before = askedModels(g).length
  await send(page, 'Say hello again')
  await expect(bubble(page)).toHaveText('Hello there.')
  expect(askedModels(g).slice(before)).not.toContain(first)

  // Picked by hand it is the person's model: asked as chosen, and its refusal is said.
  await openRoles(page)
  await page
    .locator('.tier[data-tier="medium"] .tier__pick')
    .selectOption(`cloudflare-gateway|${first}`)
  await toChat(page)
  const chosen = askedModels(g).length
  await send(page, 'And once more')
  await expect(page.locator('.unavailable')).toContainText(
    `${first} (Balanced) is not available with this key.`,
  )
  expect(askedModels(g).slice(chosen)).toContain(first)
  await openRoles(page)
  await expect(roleModel(page, 'medium')).toHaveText(first)
})

/** Every message's content the app sent to the chat route. */
const sentContents = (g: Gateway) =>
  g.requests
    .filter((r) => r.method === 'POST' && r.path === '/compat/chat/completions')
    .flatMap((r) => (JSON.parse(r.body) as { messages: { content: unknown }[] }).messages)
    .map((m) => m.content)

test('a model behind a licence: Automatic goes on without it, never agreeing for the person', async ({
  page,
  baseURL,
}) => {
  const { g } = await open(page, baseURL!, WORKERS)
  await fill(page, g)
  await submit(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()

  await openRoles(page)
  const first = await roleModel(page, 'medium').innerText()
  await toChat(page)

  // Balanced's model asks for its licence to be accepted: 403, code 5016.
  g.gated.add(first.replace('workers-ai/', ''))
  await send(page, 'Say hello')
  await expect(bubble(page)).toHaveText('Hello there.')
  await expect(page.locator('.unavailable')).toHaveCount(0)
  await expect(answer(page)).not.toContainText('hand-over')
  await expect(answer(page)).not.toContainText('Model Agreement')
  expect(askedModels(g).filter((m) => m === first)).toHaveLength(1)
  // Accepting is the person's act.
  expect(sentContents(g)).not.toContain('agree')
  await openRoles(page)
  await expect(roleModel(page, 'medium')).not.toHaveText(first)

  // Picked by hand it is the person's model: refused in the gateway's words, and not replaced.
  await page
    .locator('.tier[data-tier="smart"] .tier__pick')
    .selectOption(`cloudflare-gateway|${first}`)
  await toChat(page)
  await send(page, 'And once more')
  await expect(answer(page)).toContainText('Model Agreement')
  await expect(answer(page)).toContainText("you must submit the prompt 'agree'")
  expect(sentContents(g)).not.toContain('agree')
  await openRoles(page)
  await expect(roleModel(page, 'smart')).toHaveText(first)
})

test('however many unusable models in a row, each role goes on with its own next pick', async ({
  page,
  baseURL,
}) => {
  // Automatic ranks Workers AI ids by the size they name: Smart the largest, Balanced the middle.
  const retired = [
    '@cf/meta/llama-3.3-70b-instruct-sd',
    '@cf/meta/llama-3.1-8b-instruct',
    '@cf/meta/llama-3.1-8b-instruct-fp8',
    '@cf/meta/llama-3.1-8b-instruct-awq',
  ]
  const gated = [
    '@cf/openai/gpt-oss-120b',
    '@cf/meta/llama-3.2-11b-vision-instruct',
    '@cf/google/gemma-3-12b-it',
    '@cf/mistral/mistral-7b-instruct-v0.1',
  ]
  const nextSmart = '@cf/qwen/qwen3-30b-a3b-fp8'
  const usable = '@cf/meta/llama-3.2-3b-instruct'
  const { g } = await open(
    page,
    baseURL!,
    [...gated, ...retired, nextSmart, usable].map((m) => `workers-ai/${m}`),
  )
  for (const m of retired) g.deprecated.add(m)
  for (const m of gated) g.gated.add(m)
  await fill(page, g)
  await submit(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()

  await send(page, 'Say hello')
  await expect(bubble(page)).toHaveText('Hello there.')
  await expect(page.locator('.unavailable')).toHaveCount(0)
  await expect(answer(page)).not.toContainText('hand-over')
  // The plan is Smart's: the largest, the next largest, then the next - Smart's picks, not
  // Balanced's.
  expect(askedModels(g).slice(0, 3)).toEqual(
    [gated[0], retired[0], nextSmart].map((m) => `workers-ai/${m}`),
  )
  // Balanced went through every unusable one of its size, each asked once, to the one that answers.
  for (const m of [...retired, ...gated])
    expect(
      askedModels(g).filter((a) => a === `workers-ai/${m}`),
      m,
    ).toHaveLength(1)
  await openRoles(page)
  await expect(roleModel(page, 'smart')).toHaveText(`workers-ai/${nextSmart}`)
  await expect(roleModel(page, 'medium')).toHaveText(`workers-ai/${usable}`)
})

test('a tool call on a Workers AI model: every message goes with a string, as it takes them', async ({
  page,
  baseURL,
}) => {
  const { g } = await open(page, baseURL!, WORKERS)
  await fill(page, g)
  await submit(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()

  await send(page, 'Make me a picture of a fox')
  await expect(bubble(page)).toHaveText('Here is your fox.')
  await expect(picture(page)).toBeVisible()
  // The round after the call carried the call itself and its result, none of them refused.
  expect(g.chats.some((c) => c.toolResults.length > 0)).toBe(true)
  expect(g.refused).toEqual([])
  await expect(answer(page)).not.toContainText('hand-over')
  expect(natives(g).map((r) => r.path)).toEqual([`/workers-ai/${FLUX}`])
})

test('your own server at the same address is what it was: POST /images/generations, no native route', async ({
  page,
}) => {
  const g = await startGateway({
    models: ['llama3.1:70b', 'openai/dall-e-3'],
    // The prompted JSON a server's models are asked for.
    script: (call) => ({
      text:
        call.stage === 'planner'
          ? JSON.stringify({ reply: 'On it.', plan: ['Make the picture'], skills: [] })
          : call.stage === 'executor'
            ? !call.user.includes('- find_tools ')
              ? JSON.stringify({
                  reply: 'Searching.',
                  actions: [{ tool: 'find_tools', args: { query: 'generate image picture' } }],
                })
              : !call.user.includes('- generate_image ')
                ? JSON.stringify({
                    reply: 'Making it.',
                    actions: [{ tool: 'generate_image', args: { prompt: 'An orange fox' } }],
                  })
                : JSON.stringify({ reply: 'Made.', actions: [] })
            : call.stage === 'replanner'
              ? JSON.stringify({ decision: 'finish', reason: 'Done.' })
              : 'No picture.',
    }),
  })
  gateway = g
  await page.goto('./')
  await page.getByRole('button', { name: /^Your server/ }).click()
  await page.getByLabel('Server address').fill(`${g.url}/compat`)
  for (const [at, name, value] of [
    [0, 'CF-Access-Client-Id', ACCESS_ID],
    [1, 'CF-Access-Client-Secret', ACCESS_SECRET],
  ] as const) {
    await page.getByRole('button', { name: 'Add a header' }).click()
    await page.getByLabel('Header name').nth(at).fill(name)
    await page.getByLabel('Value').nth(at).fill(value)
  }
  await submit(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await send(page, 'Make me a picture of a fox')
  await expect(bubble(page)).toHaveText('No picture.')
  expect(g.requests.filter((r) => r.method === 'POST').map((r) => r.path)).toContain(
    '/compat/images/generations',
  )
  expect(natives(g)).toHaveLength(0)
  // Its chat, through tool rounds too, sends every message's content as a string.
  const sent = g.requests
    .filter((r) => r.method === 'POST' && r.path === '/compat/chat/completions')
    .flatMap((r) => (JSON.parse(r.body) as { messages: { content: unknown }[] }).messages)
  expect(sent.length).toBeGreaterThan(0)
  for (const m of sent) expect(typeof m.content).toBe('string')
})

test('Cloudflare’s own host is said for what it is: a browser cannot call it', async ({ page }) => {
  // Its answer to a preflight has no CORS header: to the page, no answer at all. Nothing leaves.
  await page.route('https://gateway.ai.cloudflare.com/**', (route) => route.abort('failed'))
  await page.goto('./')
  await page.getByRole('button', { name: /^Cloudflare AI Gateway/ }).click()
  await field(page, 'Gateway address').fill(
    'https://gateway.ai.cloudflare.com/v1/account/gateway/compat',
  )
  await submit(page)
  await expect(page.getByRole('alert')).toContainText(
    'A browser cannot call gateway.ai.cloudflare.com',
  )
})
