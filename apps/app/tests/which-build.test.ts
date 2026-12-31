import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { holdReload, mayReload } from '../src/state/reload-safety.ts'
import { answerWhichBuild } from '../src/switch/which-build.ts'

const WORKER = 'https://app.test/app/sw.js'

/** A container that hands the page what a test posts, and keeps what was answered. */
const page = (storageSwitch = false, may = () => true) => {
  let listener: ((event: MessageEvent) => void) | undefined
  let started = 0
  const container = {
    addEventListener: (_: string, l: (event: MessageEvent) => void) => (listener = l),
    startMessages: () => started++,
  } as unknown as ServiceWorkerContainer
  answerWhichBuild(storageSwitch, WORKER, may, container)
  const post = (data: unknown, scriptURL: string | undefined = WORKER) => {
    const answers: unknown[] = []
    listener!({
      data,
      source: scriptURL === '' ? null : { scriptURL },
      ports: [{ postMessage: (answer: unknown) => answers.push(answer) }],
    } as unknown as MessageEvent)
    return answers
  }
  return { post, started: () => started }
}

describe('the answer to a worker that asks which build a window is of', () => {
  test('its version, the side and whether it may be loaded again - nothing else', () => {
    const { post, started } = page()
    assert.deepEqual(post({ type: 'which-build' }), [
      { v: 1, storageSwitch: false, mayReload: true },
    ])
    assert.equal(started(), 1)
    assert.deepEqual(page(true, () => false).post({ type: 'which-build' }), [
      { v: 1, storageSwitch: true, mayReload: false },
    ])
  })

  test("only the app's own worker is answered, and only this question", () => {
    const { post } = page()
    assert.deepEqual(post({ type: 'which-build' }, 'https://app.test/sw.js'), [])
    assert.deepEqual(post({ type: 'which-build' }, ''), [])
    assert.deepEqual(post({ type: 'another' }), [])
    assert.deepEqual(post(null), [])
  })
})

describe('whether a window may be loaded again', () => {
  // Written out: a part taken off the list is a reload that loses it.
  const EVERY = [
    '.awr-composer2 .awr-files',
    '.awr-queued',
    '.awr-composer2--turns',
    '.awr-approval',
    '.awr-question',
    '.awr-elicit',
    'dialog[open]',
    '[role="dialog"]',
    '[role="alertdialog"]',
    '[data-unsaved]',
  ]
  /** A document with what is named on it. */
  const doc = ({
    found = [] as string[],
    fields = [] as string[],
    focused = undefined as { value: string; text: boolean } | undefined,
  } = {}) =>
    ({
      querySelector: (selector: string) =>
        selector.split(', ').some((s) => found.includes(s)) ? {} : null,
      querySelectorAll: () => fields.map((value) => ({ value })),
      activeElement: focused ? { value: focused.value, matches: () => focused.text } : null,
    }) as unknown as Document

  test('a bare page may; typed or attached or waiting may not', () => {
    assert.equal(mayReload(doc()), true)
    assert.equal(mayReload(doc({ fields: ['', '  \n'] })), true)
    assert.equal(mayReload(doc({ fields: ['', 'a draft'] })), false)
    assert.equal(mayReload(doc({ focused: { value: 'a name', text: true } })), false)
    assert.equal(mayReload(doc({ focused: { value: 'on', text: false } })), true)
    for (const selector of EVERY)
      assert.equal(mayReload(doc({ found: [selector] })), false, selector)
  })

  test('the chat still names its parts so', () => {
    const dir = new URL('../../../packages/agent-web-react/src/components/', import.meta.url)
    const source = readdirSync(dir)
      .map((file) => readFileSync(new URL(file, dir), 'utf8'))
      .join('\n')
    for (const selector of EVERY)
      for (const [, name] of selector.matchAll(/\.(awr-[\w-]+)/g))
        assert.match(source, new RegExp(`(?<![\\w-])${name}(?![\\w-])`), name)
  })

  test('a hold keeps it until given back', () => {
    let holding = false
    const off = holdReload(() => holding)
    assert.equal(mayReload(doc()), true)
    holding = true
    assert.equal(mayReload(doc()), false)
    off()
    assert.equal(mayReload(doc()), true)
  })

  test('where it cannot be told, it may not', () => {
    const broken = {
      querySelector: () => {
        throw new Error('no')
      },
    } as unknown as Document
    assert.equal(mayReload(broken), false)
  })
})
