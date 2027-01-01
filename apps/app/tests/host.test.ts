import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { host } from '#app-host'
import {
  PICTURES_IN_TOOL_RESULTS,
  seesToolPictures,
  withHostInstruction,
  withHostRules,
} from '../src/host/merge.ts'
import { visibleTabs } from '../src/ui/settings/tabs.ts'
import { systemInstruction, withoutConverters } from '../src/agent/instructions.ts'
import { PROVIDER_ORDER } from '../src/providers/registry.ts'
import type { RolePicks } from '../src/models/rank.ts'

const src = fileURLToPath(new URL('../src/', import.meta.url))
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : []
  })

describe('the host seam (src/host/)', () => {
  test('the web host: everything on, every worker named, nothing added', () => {
    assert.equal(host.name, 'web')
    const { chatsAtOnce, ...switches } = host.features
    assert.equal(chatsAtOnce, 3)
    assert.deepEqual(
      Object.values(switches),
      Object.keys(switches).map(() => true),
    )
    for (const name of ['pdf', 'scan', 'vectorize', 'onDeviceModels'] as const)
      assert.equal(typeof host.workers[name], 'function', name)
    for (const name of ['load', 'Setup', 'worker'] as const)
      assert.equal(typeof host.deviceChat?.[name], 'function', name)
    assert.equal(host.settingsTab, undefined)
    assert.equal(host.ChatBar, undefined)
    assert.equal(host.chatLabels, undefined)
    // The browser's cross-origin rule holds for the page: the extension alone says otherwise.
    assert.equal(host.siteAccess, undefined)
    // A spoken yes and a voice mode's autopilot answer as the library has them.
    assert.equal(host.voiceApprovals, undefined)
    assert.ok(PROVIDER_ORDER.includes('webllm'))
  })

  test('the licensed converters and the on-device workers are named in the web host ONLY (mutation: a worker URL back in ChatScreen → fails)', () => {
    // A build for another host (APP_HOST) must not contain them: Vite builds a worker from the
    // module that names its URL, so that module must be the web host and nothing else.
    const workers =
      /(pdf|scan|vectorize)\.worker\.ts|device-chat\.worker\.ts|device-models(-gpu)?\.worker\.ts/
    for (const path of files(src)) {
      const rel = relative(src, path).replaceAll('\\', '/')
      if (rel === 'host/web.ts') continue
      const code = readFileSync(path, 'utf8')
      // "Chat on this device" - its modules and its screen, the catalogue (model libraries'
      // addresses) with them - is reached through the host only: no import of it outside its
      // own folder and the web host.
      // (`host/types.ts` names their types only.)
      if (
        !rel.startsWith('device-chat/') &&
        !['ui/OnDeviceSetup.tsx', 'host/types.ts'].includes(rel)
      )
        for (const m of code.matchAll(/(?:import\(|from)\s*['"]([^'"]+)['"]/g))
          assert.doesNotMatch(
            m[1],
            /device-chat\/|OnDeviceSetup/,
            `${rel} imports ${m[1]} (mutation: a direct import in webllm.ts → fails)`,
          )
      for (const m of code.matchAll(/new URL\(\s*['"]([^'"]+)['"]/g))
        assert.doesNotMatch(m[1], workers, `${rel} names ${m[1]}`)
    }
    const web = readFileSync(join(src, 'host/web.ts'), 'utf8')
    for (const w of [
      'pdf.worker.ts',
      'scan.worker.ts',
      'vectorize.worker.ts',
      'device-chat.worker.ts',
      'device-models.worker.ts',
      'device-models-gpu.worker.ts',
    ])
      assert.ok(web.includes(w), w)
  })

  test("the host's rules win for its own names (mutation: the app's spread last → fails)", () => {
    const app = { tabs_close: 'allow', generate_image: 'allow', srv__x: 'deny' } as const
    const merged = withHostRules(app, { tabs_close: 'ask', windows_close: 'ask' })
    assert.equal(merged.tabs_close, 'ask')
    assert.equal(merged.windows_close, 'ask')
    assert.equal(merged.generate_image, 'allow')
    assert.equal(merged.srv__x, 'deny')
    assert.deepEqual(withHostRules(app, undefined), app)
  })

  test("the host's paragraph follows the app's instruction", () => {
    assert.equal(withHostInstruction('App.', undefined), 'App.')
    assert.equal(withHostInstruction('App.', '  '), 'App.')
    assert.equal(withHostInstruction('App.', 'Browser.'), 'App.\n\nBrowser.')
  })

  test('a tool result picture only where every role gets one', () => {
    const pick = (provider: string, vision?: boolean) => ({
      provider,
      model: { id: 'm', vision },
    })
    const picks = (a: string, b: string, c: string, vision?: boolean) =>
      ({
        smart: pick(a, vision),
        medium: pick(b, vision),
        cheap: pick(c, vision),
        distinct: 3,
      }) as unknown as RolePicks
    assert.equal(seesToolPictures(undefined), false)
    assert.equal(seesToolPictures(picks('google', 'anthropic', 'openai')), true)
    assert.equal(seesToolPictures(picks('google', 'openrouter', 'google')), false)
    assert.equal(seesToolPictures(picks('google', 'google', 'google', false)), false)
    assert.deepEqual([...PICTURES_IN_TOOL_RESULTS].sort(), ['anthropic', 'google', 'openai'])
  })

  test("Settings: the host's tab after Providers, only where the host has one", () => {
    assert.ok(!visibleTabs([]).includes('host'))
    assert.deepEqual(visibleTabs([], true).slice(0, 3), ['providers', 'host', 'models'])
  })

  test('without the converters the instruction names neither tool (mutation: a sentence reworded → fails)', () => {
    const web = systemInstruction('ask', undefined)
    assert.match(web, /pdf_to_markdown/)
    assert.match(web, /vectorize_image/)
    const hosted = withoutConverters(web)
    assert.doesNotMatch(hosted, /pdf_to_markdown|vectorize_image/)
    assert.match(hosted, /no PDF reader here/)
    assert.equal(withoutConverters(hosted), hosted)
  })
})
