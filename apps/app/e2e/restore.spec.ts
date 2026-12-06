import type { Page } from '@playwright/test'
import { discPng } from '../tests/helpers/files.ts'
import { expect, test } from './test.ts'
import { connectGoogle, mockGemini, plan, type GeminiCall, type GeminiReply } from './providers.ts'
import { LONG_ANSWER } from '../tests/helpers/long-answer.ts'

/**
 * A saved chat opened again (a reload): it is drawn at its end and STAYS there while its parts
 * come in after the first drawing - the pictures read from the workspace take the place of their
 * chips a frame later, with no run under way. Reported by the owner: a long chat with pictures
 * "loads jerkily" - it opened at its end and was left above it, the last message under the
 * message box. Every painted frame is recorded from the first node on; asserted per frame, never
 * on durations.
 */

test.use({ viewport: { width: 390, height: 800 } })

const png64 = Buffer.from(discPng()).toString('base64')
const last = (c: GeminiCall) => c.functionResponses[c.functionResponses.length - 1]
const script = (c: GeminiCall): GeminiReply => {
  if (c.model.includes('image')) return { image: png64 }
  const fox = /fox/.test(c.user)
  if (c.stage === 'planner') return plan(fox ? 'Make the picture' : 'Answer')
  if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
  if (c.stage === 'executor') {
    if (!fox) return { text: 'Done.' }
    return last(c)
      ? { text: 'Made.' }
      : { call: { name: 'generate_image', args: { prompt: 'An orange fox' } } }
  }
  return { text: fox ? 'Here is your fox.' : LONG_ANSWER }
}

const TURNS = [
  'Plan the migration',
  'Make me a picture of a fox',
  'Plan it again',
  'Another fox, please',
  'And once more the plan',
  'One more fox',
]
const PICTURES = 3

const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.locator('.awr-msg.is-pending')).toHaveCount(0, { timeout: 30_000 })
}

interface Painted {
  /** How far the view is from the end of the transcript. */
  gap: number
  messages: number
  /** Pictures of the transcript that are drawn. */
  pictures: number
}

/**
 * Records what each frame PAINTED, from the first node on - and makes the pictures late: a
 * picture's address reaches its element 300 ms after React set it, so it is drawn well after the
 * chat was (on a phone, reading a photo from the workspace takes that long), when no rendering of
 * the chat is under way to hide the jump.
 *
 * What a frame paints is the layout of its rendering step once the transcript's ResizeObserver
 * (`useFollowScroll`) has put the view back: the frame is read THERE, in an observer of a sentinel
 * resized every frame and created after the transcript's (observers are called in the order they
 * were made). Not in a task after the paint: a task that ran between the paint and it (a
 * picture's chip replaced, its address set) would be read as painted although the observer puts
 * the view back before the next paint - and reading the layout there lays out a state no frame
 * shows, the view held to a shorter transcript.
 */
const recordPainted = () => {
  const setAttribute = Element.prototype.setAttribute
  Element.prototype.setAttribute = function (name: string, value: string) {
    if (this instanceof HTMLImageElement && name === 'src' && String(value).startsWith('blob:')) {
      setTimeout(() => setAttribute.call(this, name, value), 300)
      return
    }
    setAttribute.call(this, name, value)
  }
  const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    ...src,
    set(value: string) {
      if (String(value).startsWith('blob:')) setTimeout(() => src.set!.call(this, value), 300)
      else src.set!.call(this, value)
    },
  })
  const frames: Painted[] = []
  ;(window as unknown as { painted: Painted[] }).painted = frames
  const sentinel = document.createElement('div')
  sentinel.style.cssText =
    'position:fixed;left:0;top:0;height:1px;visibility:hidden;pointer-events:none;contain:strict'
  let watched: Element | undefined
  let observer: ResizeObserver | undefined
  let odd = false
  const read = () => {
    const body = document.querySelector('.awr-chat__body')
    if (!body) return
    frames.push({
      gap: body.scrollHeight - body.scrollTop - body.clientHeight,
      messages: body.querySelectorAll('.awr-msg').length,
      pictures: [...body.querySelectorAll('img')].filter((i) => i.complete && i.naturalWidth > 0)
        .length,
    })
  }
  const tick = () => {
    if (!sentinel.isConnected) document.documentElement.append(sentinel)
    // A transcript drawn (again): its observer was made in the commit that drew it, so one made
    // now is called after it.
    const body = document.querySelector('.awr-chat__body') ?? undefined
    if (body !== watched) {
      watched = body
      observer?.disconnect()
      observer = new ResizeObserver(read)
      observer.observe(sentinel)
    }
    odd = !odd
    sentinel.style.width = odd ? '1px' : '2px'
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

test('a saved chat with pictures opens at its end and stays there while they load', async ({
  page,
}) => {
  await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  for (const text of TURNS) await send(page, text)
  await expect(page.locator('.awr-chat__body img')).toHaveCount(PICTURES)
  // The chat is saved once its run ended: the reload reads it back.
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const dbs = await indexedDB.databases()
        return dbs.some((d) => d.name === 'agent-app-chats')
      }),
    )
    .toBe(true)
  await page.waitForTimeout(500)

  await page.addInitScript(recordPainted)
  await page.reload()
  await expect(page.locator('.awr-msg')).toHaveCount(TURNS.length * 2)
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          [...document.querySelectorAll<HTMLImageElement>('.awr-chat__body img')].filter(
            (i) => i.complete && i.naturalWidth > 0,
          ).length,
      ),
    )
    .toBe(PICTURES)
  // A few frames more: what a late part would move has moved.
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  )
  const frames = await page.evaluate(() => (window as unknown as { painted: Painted[] }).painted)
  const shown = frames.filter((f) => f.messages > 0)
  expect(shown.length, 'frames painted with the chat on the screen').toBeGreaterThan(2)
  // The pictures come in after the first drawing (their chips first, a frame or two): by the
  // last frame they are drawn.
  expect(shown.at(-1)!.pictures).toBe(PICTURES)
  // The transcript scrolls, and no frame was painted away from its end.
  const away = shown.filter((f) => f.gap > 1)
  expect(away, 'frames painted away from the end of the chat').toEqual([])
  // And it is still there: the last answer is on the screen, above the message box.
  const box = await page.locator('.awr-msg').last().boundingBox()
  const footer = await page.locator('.awr-chat__footer').boundingBox()
  expect(box!.y + box!.height).toBeLessThanOrEqual(footer!.y + 1)

  // Still settling (untouched): a transcript laid out shorter for a moment between two frames -
  // the pictures gone, the layout read (the browser holds the view to the shorter transcript),
  // the pictures back - is not a move of the person's. On a slow phone that is a picture's chip
  // replaced by a picture not yet decoded; it left the chat above its end for good.
  const gap = await page.evaluate(async () => {
    const frame = () => new Promise((done) => requestAnimationFrame(done))
    const body = document.querySelector('.awr-chat__body')!
    const pictures = [...body.querySelectorAll<HTMLElement>('.awr-msg__media')]
    await frame()
    for (const p of pictures) p.style.display = 'none'
    void body.scrollHeight
    for (const p of pictures) p.style.display = ''
    await frame()
    await frame()
    return body.scrollHeight - body.scrollTop - body.clientHeight
  })
  expect(gap, 'left above the end after a part was laid out shorter for a moment').toBeLessThan(2)
})
