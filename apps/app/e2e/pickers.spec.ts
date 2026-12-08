import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { DEVICE_MODELS, modelFileUrl, type DeviceModelId } from '../src/device-models/models.ts'
import { connectGoogle, mockGemini, plan, sidewaysScroll, type GeminiCall } from './providers.ts'
import { expect, test } from './test.ts'

/**
 * ONE picker per capability (`ui/CapabilityPicker.tsx`) over the BUILT app: "On this device" is a
 * provider beside the connected ones, its models listed in the field attached under it, each with
 * its state; picking one that is not here opens its consent AT the picker, Cancel keeps the
 * selection there was, Download shows the progress there and makes it the selection when whole;
 * a model this browser cannot run is greyed with why and cannot be picked; deleted from "Manage
 * downloads", the chosen one says it needs a download, with one click to download it again.
 * Images, speech to text, read aloud and search by meaning. Downloads are of STAND-INS (as
 * `device-lcm.spec.ts`: the catalogue's sizes and hashes rewritten in the JavaScript served to the
 * test browser - the build has no switch); nothing runs them. `PICKERS_RENDERS=<dir>` writes the
 * renders (1280 / 390 / 320 px); phones (390, 320) are checked for sideways scroll either way.
 */

test.use({ colorScheme: 'dark', serviceWorkers: 'block', locale: 'en-US' })

const RENDERS = process.env.PICKERS_RENDERS
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const stub = (path: string) => new TextEncoder().encode(`stand-in for ${path}`)

/** The catalogue's sizes and hashes of these models, as the stand-ins' (in the served JS). */
const stubCatalogue = async (context: BrowserContext, ids: readonly DeviceModelId[]) => {
  const swaps = ids.flatMap((id) =>
    DEVICE_MODELS[id].files.map((f) => ({
      from: new RegExp(
        `bytes:(?:0x[0-9a-f]+|[\\d.]+(?:e\\d+)?),sha256:([\`'"])${f.sha256}\\1`,
        'g',
      ),
      bytes: stub(f.path).byteLength,
      hash: sha256(stub(f.path)),
    })),
  )
  await context.route(/\/app\/assets\/[^/?#]+\.js$/, async (route) => {
    try {
      const res = await route.fetch()
      let text = await res.text()
      for (const s of swaps)
        text = text.replace(s.from, (_m, q: string) => `bytes:${s.bytes},sha256:${q}${s.hash}${q}`)
      await route.fulfill({ response: res, body: text })
    } catch {
      /* the page went away meanwhile */
    }
  })
}

/** Hugging Face as stand-ins; `hold` keeps the answers back until released (the progress). */
const hub = async (context: BrowserContext, ids: readonly DeviceModelId[]) => {
  const files = new Map(
    ids.flatMap((id) =>
      DEVICE_MODELS[id].files.map((f) => [modelFileUrl(id, f.path), stub(f.path)] as const),
    ),
  )
  const requests: string[] = []
  let release: () => void = () => undefined
  let held: Promise<void> | undefined
  await context.route(/^https:\/\/([\w-]+\.)*(huggingface\.co|hf\.co)\//, async (route) => {
    const url = route.request().url()
    requests.push(url)
    if (held) await held
    const body = files.get(url)
    try {
      await route.fulfill(
        body
          ? {
              status: 200,
              body: Buffer.from(body),
              headers: { 'access-control-allow-origin': '*' },
            }
          : { status: 404, body: 'not here' },
      )
    } catch {
      /* the page went away meanwhile */
    }
  })
  return {
    requests,
    hold: () => {
      held = new Promise((r) => (release = r))
    },
    release: () => {
      held = undefined
      release()
    },
  }
}

const script = (c: GeminiCall) =>
  c.stage === 'planner'
    ? plan('Answer')
    : c.stage === 'replanner'
      ? { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
      : { text: 'ok' }

const render = async (page: Page, name: string, testId: string) => {
  for (const width of RENDERS ? [1280, 390, 320] : [390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await page.getByTestId(testId).first().scrollIntoViewIfNeeded()
    expect(await sidewaysScroll(page), `${name} at ${width}px`).toBeLessThanOrEqual(0)
    if (RENDERS) {
      mkdirSync(RENDERS, { recursive: true })
      await page.screenshot({ path: join(RENDERS, `after-${name}-${width}.png`) })
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 })
}

const settings = async (page: Page, tab: string) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: tab }).click()
}

const optionOf = (select: Locator, id: string) => select.locator(`option[value="${id}"]`)

/**
 * The flow every capability shares: "On this device" chosen shows its models with their state;
 * picking one that is not here asks first (Cancel keeps the selection), Download makes it the
 * selection; deleted, it needs a download.
 */
const deviceFlow = async (
  page: Page,
  o: {
    cap: string
    provider: Locator
    model: Locator
    id: DeviceModelId
    hub: Awaited<ReturnType<typeof hub>>
    selected: () => Promise<void>
    notSelected: () => Promise<void>
    render: string
  },
) => {
  const picker = page.getByTestId(`${o.cap}-picker`)
  await expect(o.provider.locator('option[value="device"]')).toHaveText('On this device')
  await o.provider.selectOption('device')
  // Its models with their state: not here = "Download · <size>"; nothing selected yet.
  await expect(optionOf(o.model, o.id)).toContainText(`${DEVICE_MODELS[o.id].label} · Download ·`)
  await expect(o.model).toHaveValue('')
  await o.notSelected()
  await render(page, `${o.render}-states`, `${o.cap}-picker`)

  // Picked: the consent opens AT the picker; Cancel keeps what was selected.
  await o.model.selectOption(o.id)
  const pending = picker.getByTestId(`${o.cap}-pending`)
  const consent = pending.getByTestId('device-consent')
  await expect(consent).toBeVisible()
  await expect(consent).toContainText('Hugging Face')
  await expect(pending.getByTestId('device-licence')).toBeVisible()
  expect(o.hub.requests, 'nothing fetched before the yes').toEqual([])
  await render(page, `${o.render}-consent`, `${o.cap}-picker`)
  await consent.getByRole('button', { name: 'Cancel' }).click()
  await expect(pending).toHaveCount(0)
  await o.notSelected()
  expect(o.hub.requests).toEqual([])

  // Again, and Download: the progress at the picker, then it is the selection.
  o.hub.hold()
  await o.model.selectOption(o.id)
  await pending.getByTestId('device-consent-ok').click()
  await expect(optionOf(o.model, o.id)).toContainText('Downloading')
  await expect(pending.getByTestId('device-progress')).toBeVisible()
  await o.notSelected()
  await render(page, `${o.render}-downloading`, `${o.cap}-picker`)
  o.hub.release()
  await expect(pending).toHaveCount(0)
  await expect(o.model).toHaveValue(o.id)
  await expect(optionOf(o.model, o.id)).toContainText('· Downloaded')
  await o.selected()
  await render(page, `${o.render}-selected`, `${o.cap}-picker`)
}

/** Deleted from "Manage downloads": the chosen model needs a download, one click away. */
const deleteChosen = async (page: Page, cap: string, id: DeviceModelId, render_: string) => {
  const picker = page.getByTestId(`${cap}-picker`)
  const manage = picker.getByTestId(`${cap}-manage`)
  await manage.locator('summary').click()
  const row = manage.getByTestId(`device-model-${id}`)
  await row.getByTestId('device-delete').click()
  await row.getByTestId('device-delete-confirm').click()
  await expect(picker.getByTestId(`${cap}-needs`)).toBeVisible()
  await expect(picker.getByTestId(`${cap}-redownload`)).toContainText('Download again')
  await render(page, `${render_}-needs`, `${cap}-picker`)
  // One click opens its consent again (the download is still asked).
  await picker.getByTestId(`${cap}-redownload`).click()
  await expect(picker.getByTestId(`${cap}-pending`).getByTestId('device-consent')).toBeVisible()
}

test.beforeEach(async ({ page }) => {
  await mockGemini(page, script)
})

test('Images: one picker - "On this device" a provider, its models with their state, the download at the picker', async ({
  page,
  context,
}) => {
  const id: DeviceModelId = 'lcm-dreamshaper-v7'
  await stubCatalogue(context, [id])
  const h = await hub(context, [id])
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await settings(page, 'Images')
  const provider = page.getByTestId('image-provider')
  await expect(provider).toHaveValue('google')
  const model = page.getByTestId('image-device-model')
  const lead = page.getByTestId('image-lead')
  // No graphics chip here: Janus-Pro is listed, greyed, with why - and cannot be picked.
  await provider.selectOption('device')
  const janus = optionOf(model, 'janus-pro-1b')
  await expect(janus).toContainText('Not available on this device: no WebGPU')
  await expect(janus).toBeDisabled()
  await provider.selectOption('google')
  await deviceFlow(page, {
    cap: 'image',
    provider,
    model,
    id,
    hub: h,
    selected: async () => {
      await expect(lead).toHaveAttribute('data-maker', 'device')
      await expect(page.getByTestId('image-device-note')).toContainText(
        'Pictures are made by LCM-Dreamshaper v7 on this device',
      )
    },
    notSelected: () => expect(lead).toHaveAttribute('data-maker', 'provider'),
    render: 'images',
  })
  // Kept across a reload.
  await page.reload()
  await settings(page, 'Images')
  await expect(page.getByTestId('image-provider')).toHaveValue('device')
  await expect(page.getByTestId('image-device-model')).toHaveValue(id)
  await deleteChosen(page, 'image', id, 'images')
  // Gone: no provider takes over by itself.
  await expect(page.getByTestId('image-provider')).toHaveValue('device')
})

test('Speech to text: one picker, the download at it, then the device recognises', async ({
  page,
  context,
}) => {
  const id: DeviceModelId = 'moonshine-base'
  await stubCatalogue(context, [id])
  const h = await hub(context, [id])
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await settings(page, 'Voice')
  const provider = page.getByTestId('stt-provider')
  await expect(provider).toHaveValue('google')
  await deviceFlow(page, {
    cap: 'stt',
    provider,
    model: page.getByTestId('stt-device-model'),
    id,
    hub: h,
    selected: () =>
      expect(page.locator('[data-testid="stt-sends"][data-engine="device"]')).toContainText(
        'Moonshine',
      ),
    notSelected: () =>
      expect(page.locator('[data-testid="stt-sends"][data-engine="device"]')).toHaveCount(0),
    render: 'stt',
  })
  await deleteChosen(page, 'stt', id, 'stt')
})

test('Read aloud: one picker, a voice model downloaded at it, then its voices', async ({
  page,
  context,
}) => {
  const id: DeviceModelId = 'supertonic-3'
  await stubCatalogue(context, [id])
  const h = await hub(context, [id])
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await settings(page, 'Voice')
  const provider = page.getByTestId('tts-provider')
  await expect(provider).toHaveValue('browser')
  await deviceFlow(page, {
    cap: 'tts',
    provider,
    model: page.getByTestId('read-model'),
    id,
    hub: h,
    selected: () => expect(page.getByTestId('read-model-voice')).toBeVisible(),
    notSelected: () => expect(page.getByTestId('read-model-voice')).toHaveCount(0),
    render: 'tts',
  })
  await deleteChosen(page, 'tts', id, 'tts')
})

test('Search by meaning: one picker, a model downloaded at it, then it can be turned on', async ({
  page,
  context,
}) => {
  const id: DeviceModelId = 'embeddinggemma-2'
  await stubCatalogue(context, [id])
  const h = await hub(context, [id])
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await settings(page, 'Memory')
  const part = page.getByTestId('semantic-search')
  const provider = part.getByTestId('semantic-provider')
  await expect(provider).toHaveValue('google')
  const sends = part.locator('[data-testid="semantic-sends"][data-engine="device"]')
  await deviceFlow(page, {
    cap: 'semantic',
    provider,
    model: part.getByTestId('semantic-device-model'),
    id,
    hub: h,
    selected: () => expect(sends).toContainText('EmbeddingGemma'),
    notSelected: () => expect(sends).toHaveCount(0),
    render: 'semantic',
  })
  // Turned on with it; deleted, it turns itself off and says why (never a provider instead).
  await part.getByRole('switch', { name: 'Search by meaning' }).click()
  await expect(part.getByTestId('semantic-progress')).toBeVisible()
  const manage = part.getByTestId('semantic-manage')
  await manage.locator('summary').click()
  const row = manage.getByTestId(`device-model-${id}`)
  await row.getByTestId('device-delete').click()
  await row.getByTestId('device-delete-confirm').click()
  await expect(part.getByTestId('semantic-stopped')).toHaveAttribute('data-reason', 'device')
  await render(page, 'semantic-gone', 'semantic-picker')
})
