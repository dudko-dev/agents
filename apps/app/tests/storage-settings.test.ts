// The settings on the storage ports (`src/storage/settings.ts`) over the reference backend of the
// contract: what becomes of a change that could not be written, with two tabs on one row, and the
// table of which permission is the stricter (`src/storage/stricter.ts`). What the adapter does the
// SAME as `state/settings.ts` is held by the differential test in
// `packages/agent-store-indexeddb/e2e/adapters-records.spec.ts`.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { createMemoryBackend } from '../../../packages/agent-protocol/storage/reference/memory.ts'
import type { PortBackend } from '../src/storage/ports.ts'
import { PortSettings } from '../src/storage/settings.ts'
import { BUDGETED, STRICTER, type Tighten } from '../src/storage/stricter.ts'
import { HELPER_LIMITS } from '../src/agent/helpers.ts'
import { BOUNDS, type AgentPrefs, type ModelTunings } from '../src/agent/tuning.ts'
import { DEFAULT_SETTINGS, type AppSettings } from '../src/state/settings.ts'

/** How a tab's next calls go. `blind`: and the row cannot be read again after the put. */
type Mode = '' | 'put' | 'put-blind' | 'answer' | 'answer-blind' | 'get'

const flaky = (backend: PortBackend) => {
  const tab = { mode: '' as Mode, put: false }
  const call: PortBackend['call'] = async (op, args) => {
    const { mode } = tab
    if (op === 'kv.get' && (mode === 'get' || (tab.put && mode.endsWith('blind'))))
      throw new Error('no get')
    if (op === 'kv.put' && mode.startsWith('put')) {
      tab.put = true
      throw new Error('no put')
    }
    const answer = await backend.call(op, args)
    if (op === 'kv.put' && mode.startsWith('answer')) {
      tab.put = true
      throw new Error('no answer')
    }
    return answer
  }
  return { tab, backend: { call } }
}

const two = async () => {
  const backend = createMemoryBackend()
  const make = async () => {
    const { tab, backend: mine } = flaky(backend)
    const settings = new PortSettings(mine)
    let told = 0
    settings.onFailed(() => (told += 1))
    await settings.load()
    const as = async (mode: Mode, what: () => void | Promise<unknown>) => {
      Object.assign(tab, { mode, put: false })
      await what()
      await settings.flush()
      tab.mode = ''
    }
    return {
      settings,
      as,
      read: () => settings.read(),
      told: () => told,
      update: (patch: Parameters<PortSettings['update']>[0], mode: Mode = '') =>
        as(mode, () => void settings.update(patch)),
      load: (mode: Mode = '') => as(mode, () => settings.load()),
    }
  }
  const stored = async () => {
    const s = new PortSettings(backend)
    await s.load()
    return s.read()
  }
  return { backend, a: await make(), b: await make(), stored }
}

const toggle = (list: string[], name: string) =>
  list.includes(name) ? list.filter((n) => n !== name) : [...list, name]
const pin = (id: string) => (s: AppSettings) => ({
  pinnedModels: toggle(
    (s.pinnedModels ?? []).map((m) => m.id),
    id,
  ).map((id) => ({ provider: 'openai' as const, id })),
})
const pins = (s: AppSettings) => (s.pinnedModels ?? []).map((m) => m.id)

describe('which permission is the stricter', () => {
  test('every field of the settings is in the table', () => {
    const source = readFileSync(new URL('../src/state/settings.ts', import.meta.url), 'utf8')
    const body = /export interface AppSettings \{\n([\s\S]*?)\n\}/.exec(source)![1]!
    const fields = [...body.matchAll(/^ {2}(\w+)\??:/gm)].map((m) => m[1]!)
    assert.ok(fields.length > 40 && fields.includes('approvalMode'), 'the type was not read')
    for (const field of Object.keys(DEFAULT_SETTINGS)) assert.ok(fields.includes(field), field)
    assert.deepEqual(Object.keys(STRICTER).sort(), fields.sort())
  })

  test('each rule takes the stricter of two, whichever way round', () => {
    const model = { provider: 'openai' as const, id: 'm' }
    // Loosest first.
    const order: { [K in keyof AppSettings]?: AppSettings[K][] } = {
      approvalMode: ['autopilot', 'ask-writes', 'ask-all', 'read-only'],
      webSearch: [true, false],
      imageGeneration: [true, false],
      memory: [true, false],
      subagents: [true, false],
      localSearch: [true, false],
      runJs: [true, false],
      runSql: [true, false],
      workspace: [true, false],
      egress: [true, false],
      // No host listed is any public host.
      egressAllow: ['', 'a.example, b.example', 'a.example'],
      // A site taken off, or its permission to change data, is the stricter.
      siteKeys: [
        [
          { host: 'a.example', headers: ['Authorization'], write: true },
          { host: 'b.example', headers: ['X-Api-Key'] },
        ],
        [{ host: 'a.example', headers: ['Authorization'], write: true }],
        [{ host: 'a.example', headers: ['Authorization'] }],
        [],
      ],
      semanticSearch: [true, false],
      autoAcross: [true, false],
      semanticEngine: ['provider', 'device'],
      imageEngine: ['provider', 'device'],
      sttEngine: ['provider', 'device'],
      readAloudEngine: ['provider', 'device'],
      decisionRole: [{ engine: 'provider', model }, { engine: 'device' }, undefined],
      pictures: ['generate', 'ask', 'draw'],
      dictationEngine: ['browser', 'provider'],
      skillsOff: [[], ['one'], ['one', 'two']],
      selfSettings: [true, false],
      selfSettingsOff: [[], ['one'], ['one', 'two']],
      voiceChat: [true, false],
      voiceChatSilenceMinutes: [10, 3, 1],
      voiceChatMaxMinutes: [60, 30, 5],
      voiceChatStrict: [false, true],
      voiceChatAutopilot: [true, false],
      voiceChatAutopilotSeenVersion: [2, 0],
      voiceChatConsent: [['google', 'openai'], ['google'], []],
      voiceChatTasks: [true, false],
      voiceTurnsBargeInMode: ['confirmed', 'auto', 'off'],
      voiceTurnsBargeIn: [true, false],
      // 0 is no budget at all.
      voiceChatTaskTokens: [0, 1_000_000, 250_000],
    }
    // The fields of several limits have their own tests below.
    const rules = Object.entries(STRICTER).filter(
      ([field, rule]) => rule !== null && !BUDGETED.has(field as keyof AppSettings),
    )
    assert.deepEqual(Object.keys(order).sort(), rules.map(([k]) => k).sort())
    for (const [field, rule] of rules) {
      const values = order[field as keyof AppSettings] as unknown[]
      const tighten = rule as Tighten<unknown>
      for (const [i, loose] of values.entries())
        for (const strict of values.slice(i + 1)) {
          assert.deepEqual(tighten(loose, strict), strict, `${field} ${i} chosen`)
          assert.equal(tighten(strict, loose), strict, `${field} ${i} stored`)
        }
    }
    // Two lists, neither within the other: both switched off stay off.
    assert.deepEqual(STRICTER.skillsOff!(['one'], ['two']), ['one', 'two'])
  })

  test('each budget is stricter lower, by what unset means for it', () => {
    const tighten = STRICTER.agentPrefs!
    // Loosest first; undefined: unset.
    const order = {
      maxPlanSteps: [30, 9, undefined, 7, 1],
      maxIterations: [50, 9, undefined, 7, 1],
      helpersPerRun: [10, 5, undefined, 3, 0],
      maxToolCalls: [undefined, 500, 1],
      maxTotalTokens: [undefined, 100_000_000, 10_000],
    }
    const of = (field: string, value: number | undefined): AgentPrefs | undefined =>
      value === undefined ? undefined : { [field]: value }
    for (const [field, values] of Object.entries(order))
      for (const [i, loose] of values.entries())
        for (const strict of values.slice(i + 1)) {
          const chosen = of(field, strict)
          assert.deepEqual(tighten(of(field, loose), chosen), chosen, `${field} ${loose} ${strict}`)
          assert.equal(tighten(chosen, of(field, loose)), chosen, `${field} ${strict} stored`)
        }
    // One by one, and nothing else of the preferences.
    assert.deepEqual(
      tighten(
        { maxToolCalls: 5, maxPlanSteps: 20, compaction: false },
        { maxToolCalls: 50, maxPlanSteps: 4, threshold: 60 },
      ),
      { maxToolCalls: 5, maxPlanSteps: 4, compaction: false },
    )
    // No limit of answers, of time or of compaction is in the table.
    const stored = { maxRevisions: 5, stepTimeoutSec: 600 }
    assert.equal(
      tighten(stored, { maxRevisions: 0, stepTimeoutSec: 30, compaction: false }),
      stored,
    )
  })

  test('unset means in the table what it means where the budget is kept', () => {
    const core = readFileSync(
      new URL('../../../packages/agent-web/src/config.ts', import.meta.url),
      'utf8',
    )
    for (const field of ['maxPlanSteps', 'maxIterations', 'maxToolCalls'] as const)
      assert.match(core, new RegExp(`${field}: c\\.${field} \\?\\? ${BOUNDS[field].auto},`), field)
    assert.equal(BOUNDS.helpersPerRun.auto, HELPER_LIMITS.perRun)
    // A token cap of 0 or none is no cap (the core's `over`).
    const limits = readFileSync(
      new URL('../../../packages/agent-web/src/limits.ts', import.meta.url),
      'utf8',
    )
    assert.match(limits, /typeof cap === 'number' && cap > 0 &&/)
    assert.equal(BOUNDS.maxTotalTokens.auto, 0)
  })

  test('the output cap: the lower of two numbers, and against unset neither', () => {
    const tighten = STRICTER.modelTuning!
    const at = (outputCap?: number, window = 8000): ModelTunings => ({
      'openai|m': { window, ...(outputCap ? { outputCap } : {}) },
    })
    assert.deepEqual(tighten(at(2000), at(1000, 9000)), at(1000))
    for (const [stored, chosen] of [
      [at(1000), at(2000)],
      [at(undefined), at(1000)],
      [at(1000), at(undefined)],
      [at(1000), undefined],
      [undefined, at(1000)],
    ])
      assert.equal(tighten(stored, chosen), stored)
  })
})

describe('a change that could not be written', () => {
  test('goes with the next one while the row is as it was', async () => {
    const { a, stored } = await two()
    await a.update({ approvalMode: 'autopilot', language: 'de' }, 'put')
    await a.update(pin('x'), 'put')
    await a.load()
    assert.deepEqual(
      [a.read().approvalMode, a.read().language, pins(a.read())],
      ['autopilot', 'de', ['x']],
    )
    assert.equal((await stored()).approvalMode, 'ask-writes')
    await a.update({ appearance: 'paper' })
    const now = await stored()
    assert.deepEqual([now.approvalMode, now.language, pins(now)], ['autopilot', 'de', ['x']])
    assert.equal(a.told(), 2)
  })

  test('is dropped once the row has changed, though the value is the same again', async () => {
    for (const away of [['read-only'], ['ask-all', 'read-only']] as const) {
      const { a, b, stored } = await two()
      await b.update({ approvalMode: 'read-only' })
      await a.load()
      await a.update({ approvalMode: 'autopilot', language: 'fr' }, 'put')
      for (const approvalMode of away) await b.update({ approvalMode })
      await a.update({ appearance: 'paper' })
      const now = await stored()
      assert.deepEqual(
        [now.approvalMode, now.language, now.appearance],
        ['read-only', 'auto', 'paper'],
      )
      assert.deepEqual([a.read().approvalMode, a.read().language], ['read-only', 'auto'])
      // Once when the write failed, once when it was given up.
      assert.equal(a.told(), 2)
    }
  })

  test('keeps a stricter permission for this page, and does not write it over', async () => {
    const { a, b, stored } = await two()
    await b.update({ approvalMode: 'ask-all' })
    await a.update({ approvalMode: 'read-only', webSearch: false, language: 'de' }, 'put')
    await b.update({ approvalMode: 'autopilot', webSearch: true })
    await a.load()
    assert.deepEqual(
      [a.read().approvalMode, a.read().webSearch, a.read().language],
      ['read-only', false, 'auto'],
    )
    await a.update({ appearance: 'paper' })
    assert.deepEqual(
      [(await stored()).approvalMode, (await stored()).webSearch],
      ['autopilot', true],
    )
    assert.equal(a.read().approvalMode, 'read-only')
    // Chosen again, it is the person's: written, and followed from then on.
    await a.update({ approvalMode: 'read-only' })
    assert.equal((await stored()).approvalMode, 'read-only')
    await b.update({ approvalMode: 'ask-writes' })
    await a.load()
    assert.equal(a.read().approvalMode, 'ask-writes')
  })

  test('where no row could be read, it is dropped at once, but for a stricter one', async () => {
    const { a, b, stored } = await two()
    await b.update({ approvalMode: 'autopilot' })
    await a.load()
    await a.update({ approvalMode: 'read-only', language: 'de' }, 'get')
    assert.equal(a.told(), 1)
    assert.deepEqual([a.read().approvalMode, a.read().language], ['read-only', 'auto'])
    await a.update({ appearance: 'paper' })
    assert.equal((await stored()).approvalMode, 'autopilot')
    assert.equal(a.read().approvalMode, 'read-only')
  })

  test('a later choice that found no row does not bring an older one back', async () => {
    const { a, stored } = await two()
    await a.update({ language: 'de', approvalMode: 'autopilot' }, 'put')
    await a.update({ language: 'fr', approvalMode: 'read-only' }, 'get')
    await a.update({ appearance: 'paper' })
    const now = await stored()
    assert.deepEqual([now.language, now.approvalMode], ['auto', 'ask-writes'])
    assert.equal(a.read().approvalMode, 'read-only')

    // A looser one does not undo a stricter one that is still to be written.
    const other = await two()
    await other.a.update({ approvalMode: 'read-only' }, 'put')
    await other.a.update({ approvalMode: 'autopilot' }, 'get')
    await other.a.update({ appearance: 'paper' })
    assert.equal((await other.stored()).approvalMode, 'read-only')
  })

  test('a lost answer is not a failure, and a pin is not made twice', async () => {
    for (const mode of ['answer', 'answer-blind'] as const) {
      const { a, b, stored } = await two()
      await a.update(pin('x'), mode)
      assert.equal(a.told(), mode === 'answer' ? 0 : 1)
      await b.update({ language: 'de' })
      await a.load()
      assert.deepEqual(pins(a.read()), ['x'], mode)
      await a.update({ appearance: 'paper' })
      assert.deepEqual(pins(await stored()), ['x'], mode)
    }
    // And where nothing changed it since, the row says it was written: nobody is told twice.
    const { a, stored } = await two()
    await a.update(pin('x'), 'answer-blind')
    await a.load()
    await a.update({ appearance: 'paper' })
    assert.deepEqual(pins(await stored()), ['x'])
    assert.equal(a.told(), 1)
  })

  test('a function of a held permission starts from what the person saw', async () => {
    const { a, b, stored } = await two()
    await a.update({ skillsOff: ['one'] }, 'put')
    await b.update({ language: 'de' })
    await a.load()
    assert.deepEqual(a.read().skillsOff, ['one'])
    // Seen switched off, switched on again: not toggled off over the stored list, which has it on.
    await a.update((s) => ({ skillsOff: toggle(s.skillsOff, 'one') }))
    assert.deepEqual([(await stored()).skillsOff, a.read().skillsOff], [[], []])
  })

  test('a restore is the person’s choice of every field, those it lacks too', async () => {
    const { a, b, stored } = await two()
    await a.update(pin('x'))
    await a.update({ approvalMode: 'read-only' }, 'put')
    await b.update({ language: 'de' })
    await a.load()
    assert.equal(a.read().approvalMode, 'read-only')
    const { pinnedModels: _, ...backup } = a.read()
    await a.as('', () => a.settings.write({ ...backup, approvalMode: 'ask-writes' }))
    const now = await stored()
    assert.deepEqual(
      [a.read().approvalMode, now.approvalMode, pins(now)],
      ['ask-writes', 'ask-writes', []],
    )
  })

  test('a lower budget holds in this page, as a permission does', async () => {
    const { a, b, stored } = await two()
    await b.update({
      agentPrefs: { maxToolCalls: 40 },
      modelTuning: { 'openai|m': { outputCap: 4000 } },
    })
    await a.load()
    await a.update(
      {
        agentPrefs: { maxToolCalls: 10, maxPlanSteps: 20 },
        modelTuning: { 'openai|m': { outputCap: 1000 } },
        dictationEngine: 'provider',
      },
      'put',
    )
    await b.update({
      agentPrefs: { maxToolCalls: 100, maxTotalTokens: 50_000 },
      modelTuning: { 'openai|m': { outputCap: 8000 } },
      dictationEngine: 'browser',
    })
    await a.load()
    const read = a.read()
    assert.deepEqual(read.agentPrefs, { maxToolCalls: 10, maxTotalTokens: 50_000 })
    assert.deepEqual(read.modelTuning, { 'openai|m': { outputCap: 1000 } })
    assert.equal(read.dictationEngine, 'provider')
    await a.update({ appearance: 'paper' })
    const now = await stored()
    assert.deepEqual(
      [now.agentPrefs?.maxToolCalls, now.modelTuning?.['openai|m']?.outputCap, now.dictationEngine],
      [100, 8000, 'browser'],
    )
  })

  test('an older lower budget still waits when a later change found no row', async () => {
    const { a, stored } = await two()
    await a.update({ agentPrefs: { maxToolCalls: 10, compaction: false } }, 'put')
    await a.update({ agentPrefs: { maxToolCalls: 50, maxPlanSteps: 2, threshold: 60 } }, 'get')
    // The page: the lower of each, its own failed choices.
    assert.deepEqual(a.read().agentPrefs, { maxToolCalls: 10, maxPlanSteps: 2 })
    await a.update({ appearance: 'paper' })
    assert.deepEqual((await stored()).agentPrefs, { maxToolCalls: 10 })

    // Nothing older that is stricter than what is stored: it does not come back.
    const other = await two()
    await other.a.update({ agentPrefs: { compaction: false, maxToolCalls: 10 } })
    await other.a.update({ agentPrefs: { maxToolCalls: 90 } }, 'put')
    await other.a.update({ agentPrefs: { threshold: 60, maxToolCalls: 200 } }, 'get')
    await other.a.update({ appearance: 'paper' })
    assert.deepEqual((await other.stored()).agentPrefs, { compaction: false, maxToolCalls: 10 })
  })

  test('a whole write that failed, and a last backup time', async () => {
    const { a, b, stored } = await two()
    await a.as('put', () => a.settings.write({ ...a.read(), language: 'de' }))
    await a.update({ appearance: 'paper' })
    assert.equal((await stored()).language, 'de')

    await a.as('', () => a.settings.writeLastBackup(100))
    await a.as('put', () => a.settings.writeLastBackup(200))
    assert.equal(a.settings.readLastBackup(), 200)
    await a.load()
    assert.equal(a.settings.readLastBackup(), 200)
    await b.as('', () => b.settings.writeLastBackup(300))
    await a.load()
    assert.equal(a.settings.readLastBackup(), 300)
  })
})

// Two tabs at random, with failing puts, lost answers and failing gets, against a model of the
// rules that knows nothing of how the adapter keeps them.
describe('two tabs at random', () => {
  interface Model {
    language: string
    approvalMode: string
    webSearch: boolean
    skillsOff: string[]
    pinned: string[]
  }
  type Patch = Partial<Model>
  type Make = (s: Model) => Patch
  const MODES = ['autopilot', 'ask-writes', 'ask-all', 'read-only']
  const strict: Partial<Record<keyof Model, (stored: any, chosen: any) => any>> = {
    approvalMode: (s, c) => (MODES.indexOf(c) > MODES.indexOf(s) ? c : s),
    webSearch: (s, c) => (c ? s : c),
    skillsOff: (s: string[], c: string[]) =>
      c.every((n) => s.includes(n)) ? s : [...new Set([...s, ...c])],
  }
  const tighten = (s: Model, held: Patch): Model => {
    const out: any = { ...s }
    for (const [k, v] of Object.entries(held)) out[k] = strict[k as keyof Model]!(out[k], v)
    return out
  }
  const project = (s: AppSettings): Model => ({
    language: s.language,
    approvalMode: s.approvalMode,
    webSearch: s.webSearch,
    skillsOff: [...s.skillsOff].sort(),
    pinned: pins(s),
  })
  const real = (p: Patch): Partial<AppSettings> => {
    const { pinned, ...rest } = p
    return {
      ...(rest as Partial<AppSettings>),
      ...(pinned ? { pinnedModels: pinned.map((id) => ({ provider: 'openai', id })) } : {}),
    }
  }
  const sorted = (s: Model): Model => ({ ...s, skillsOff: [...s.skillsOff].sort() })

  const run = async (seed: number) => {
    let state = seed * 7919 + 3
    const rnd = (n: number) => (state = (state * 48271) % 2147483647) % n
    const { a, b, stored } = await two()
    const start = project(await stored())
    const store = { value: start, version: 0 }
    interface Kept {
      values: Patch
      over: number
      tried: string
    }
    const models = [a, b].map(() => ({
      known: start,
      version: 0,
      kept: undefined as Kept | undefined,
      held: {} as Patch,
    }))
    type Tab = (typeof models)[number]
    const same = (x: Model, y: string) => JSON.stringify(x) === y
    const hold = (t: Tab, values: Patch) => {
      for (const [key, value] of Object.entries(values)) {
        const k = key as keyof Model
        const rule = strict[k]
        if (!rule || rule(t.known[k], value) === t.known[k]) continue
        ;(t.held as any)[k] = k in t.held ? rule(t.held[k], value) : value
      }
    }
    const see = (t: Tab) => {
      t.known = store.value
      t.version = store.version
      if (!t.kept) return
      if (same(store.value, t.kept.tried)) t.kept = undefined
      else if (t.kept.over !== store.version) {
        hold(t, t.kept.values)
        t.kept = undefined
      }
    }
    const base = (t: Tab): Model => ({ ...t.known, ...t.kept?.values })
    const view = (t: Tab) => tighten(base(t), t.held)

    const choose = (t: Tab, make: Make, mode: Mode) => {
      const saw: any = {}
      const seen: any = view(t)
      for (const k of Object.keys(make(seen)) as (keyof Model)[])
        if (k in t.held) {
          saw[k] = seen[k]
          delete t.held[k]
        }
      if (mode === 'get') {
        const fields = make(tighten(base(t), saw))
        for (const [key, value] of Object.entries(fields)) {
          const k = key as keyof Model
          const kept: any = t.kept?.values
          if (kept && k in kept && (!strict[k] || strict[k]!(kept[k], value) !== kept[k]))
            delete kept[k]
        }
        hold(t, fields)
        return
      }
      see(t)
      const under = base(t)
      const fields = make(tighten(under, saw))
      const whole = { ...under, ...fields }
      const over = t.version
      if (!mode.startsWith('put')) {
        store.value = whole
        store.version += 1
      }
      // Where the row can be read again and holds what was tried, it is written.
      if (
        mode === '' ||
        mode === 'answer' ||
        (mode === 'put' && same(store.value, JSON.stringify(whole)))
      ) {
        t.kept = undefined
        t.known = whole
        t.version = store.version
      } else {
        const values = { ...t.kept?.values, ...fields }
        t.kept = { values, over, tried: JSON.stringify(whole) }
      }
    }

    const log: string[] = []
    for (let step = 0; step < 60; step++) {
      const i = rnd(2)
      const tab = [a, b][i]!
      const model = models[i]!
      const mode = (['', '', '', '', 'put', 'put-blind', 'answer', 'answer-blind', 'get'] as const)[
        rnd(9)
      ]!
      const kind = rnd(12)
      if (kind < 8) {
        const id = `p${rnd(3)}`
        const name = `s${rnd(2)}`
        const fixed: Patch = [
          { language: ['de', 'fr', 'auto'][rnd(3)]! },
          { approvalMode: MODES[rnd(4)]! },
          { webSearch: rnd(2) === 0 },
          { approvalMode: MODES[rnd(4)]!, language: ['de', 'fr'][rnd(2)]! },
        ][rnd(4)]!
        const [label, make]: [string, Make] =
          kind < 4
            ? [JSON.stringify(fixed), () => fixed]
            : kind < 6
              ? [`pin ${id}`, (s) => ({ pinned: toggle(s.pinned, id) })]
              : [`skill ${name}`, (s) => ({ skillsOff: toggle(s.skillsOff, name) })]
        log.push(`${'AB'[i]} ${label} ${mode}`)
        choose(model, make, mode)
        await tab.update(kind < 4 ? real(fixed) : (s) => real(make(project(s))), mode)
      } else {
        const get = mode === 'get'
        log.push(`${'AB'[i]} load ${get ? 'get' : ''}`)
        if (!get) see(model)
        await tab.load(get ? 'get' : '')
      }
      const where = `seed ${seed}: ${log.join(' | ')}`
      assert.deepEqual(sorted(project(await stored())), sorted(store.value), `stored, ${where}`)
      for (const [j, t] of [a, b].entries())
        assert.deepEqual(project(t.read()), sorted(view(models[j]!)), `${'AB'[j]} reads, ${where}`)
    }
  }

  test('what is stored and what each tab reads are the model of the rules', async () => {
    for (let seed = 1; seed <= 300; seed++) await run(seed)
  })

  test('nothing is loosened by a retry over a row the other tab wrote', async () => {
    for (let seed = 1; seed <= 300; seed++) {
      let state = seed * 104729 + 7
      const rnd = (n: number) => (state = (state * 48271) % 2147483647) % n
      const backend = createMemoryBackend()
      let version = 0
      let now = 'ask-writes'
      const tabs = [0, 1].map(() => {
        const t = flaky(backend)
        // The version each permission this tab chose was chosen over, and what was chosen.
        const chose: { value?: string; over?: number; fresh: boolean } = { fresh: false }
        const call: PortBackend['call'] = async (op, args) => {
          if (op === 'kv.get' && chose.fresh && chose.over === undefined) chose.over = version
          const failsToStore = op === 'kv.put' && t.tab.mode.startsWith('put')
          if (op === 'kv.put' && !failsToStore) {
            const next = (args as any).json.approvalMode as string
            if (MODES.indexOf(next) < MODES.indexOf(now))
              assert.ok(
                chose.value === next && (chose.fresh || chose.over === version),
                `seed ${seed}: ${next} put over ${now}, chosen over ${chose.over}, now ${version}`,
              )
            now = next
            version += 1
          }
          return t.backend.call(op, args)
        }
        return { tab: t.tab, chose, settings: new PortSettings({ call }) }
      })
      for (const t of tabs) await t.settings.load()
      for (let step = 0; step < 40; step++) {
        const t = tabs[rnd(2)]!
        Object.assign(t.tab, {
          mode: (['', '', 'put', 'put-blind', 'answer', 'answer-blind', 'get'] as const)[rnd(7)],
          put: false,
        })
        if (rnd(3) === 0) await t.settings.load()
        else if (rnd(2) === 0) t.settings.update({ language: rnd(2) ? 'de' : 'fr' })
        else {
          Object.assign(t.chose, { value: MODES[rnd(4)], over: undefined, fresh: true })
          t.settings.update({ approvalMode: t.chose.value as AppSettings['approvalMode'] })
        }
        await t.settings.flush()
        t.chose.fresh = false
        t.tab.mode = ''
      }
    }
  })
})

describe('what a window of the release before wrote to its own key', () => {
  /** The settings as that release writes them: the whole of them, as text. */
  const old = (chosen: Partial<AppSettings> = {}) =>
    JSON.stringify({ ...DEFAULT_SETTINGS, ...chosen })

  /** What the move writes of `text` (`LocalSettingsHandler`): the row, and the text itself. */
  const move = async (backend: PortBackend, text: string) => {
    await backend.call('kv.put', { ns: 'settings', key: 'app', json: JSON.parse(text) })
    await backend.call('kv.put', { ns: 'settings', key: 'previous-window', json: text })
  }

  /** A moved store, then the app open on it. */
  const moved = async (text: string) => {
    const t = await two()
    await move(t.backend, text)
    await t.a.load()
    await t.a.settings.takeOver(text)
    return t
  }

  const noted = async (backend: PortBackend) =>
    (
      (await backend.call('kv.get', { ns: 'settings', key: 'previous-window' })) as {
        json: unknown
      } | null
    )?.json

  test('only what it made stricter is taken over', async () => {
    const start = old({ webSearch: true, memory: false, approvalMode: 'ask-writes' })
    const { a, stored } = await moved(start)
    const told = await a.settings.takeOver(
      old({ webSearch: false, memory: true, approvalMode: 'ask-all' }),
    )
    for (const now of [a.read(), await stored(), told!]) {
      assert.equal(now.webSearch, false)
      assert.equal(now.approvalMode, 'ask-all')
      assert.equal(now.memory, false)
    }
    await a.settings.takeOver(old({ webSearch: false, approvalMode: 'autopilot' }))
    assert.equal(a.read().approvalMode, 'ask-all')
  })

  test('what the person loosens afterwards stays loose, over every later look', async () => {
    const { a, b, stored } = await moved(old({ webSearch: true }))
    await a.settings.takeOver(old({ webSearch: false }))
    await a.update({ webSearch: true })
    await a.settings.takeOver(old({ webSearch: false }))
    // Another page of the app, or this one at its next start: the same old text.
    await b.load()
    await b.settings.takeOver(old({ webSearch: false }))
    // And a change of something else in the old window.
    await b.settings.takeOver(old({ webSearch: false, runJs: false }))
    assert.equal((await stored()).webSearch, true)
    assert.equal((await stored()).runJs, false)
  })

  test('what was strict there before the move does not come back with a later change', async () => {
    const start = old({
      agentPrefs: { maxToolCalls: 5, maxPlanSteps: 3 },
      skillsOff: ['one'],
      modelTuning: { 'google|g': { outputCap: 1000 }, 'google|h': { outputCap: 1000 } },
    })
    const { a, stored } = await moved(start)
    await a.update({
      agentPrefs: { maxToolCalls: 50, maxPlanSteps: 9 },
      skillsOff: [],
      modelTuning: { 'google|g': { outputCap: 9000 }, 'google|h': { outputCap: 9000 } },
    })
    await a.settings.takeOver(
      old({
        agentPrefs: { maxToolCalls: 5, maxPlanSteps: 2 },
        skillsOff: ['one', 'two'],
        modelTuning: { 'google|g': { outputCap: 1000 }, 'google|h': { outputCap: 500 } },
      }),
    )
    const now = await stored()
    assert.deepEqual(now.agentPrefs, { maxToolCalls: 50, maxPlanSteps: 2 })
    assert.deepEqual(now.skillsOff, ['two'])
    assert.equal(now.modelTuning?.['google|g']?.outputCap, 9000)
    assert.equal(now.modelTuning?.['google|h']?.outputCap, 500)
  })

  test('the first look compares with what the move converted: a change made meanwhile counts', async () => {
    const { backend, a, stored } = await two()
    await move(backend, old({ webSearch: true }))
    await a.load()
    await a.settings.takeOver(old({ webSearch: false }))
    assert.equal((await stored()).webSearch, false)
  })

  test('where it cannot be written the page is stricter, and the next look writes it', async () => {
    const { a, stored } = await moved(old({ webSearch: true }))
    await a.as('put', () => a.settings.takeOver(old({ webSearch: false })))
    assert.equal(a.read().webSearch, false)
    assert.equal(a.told(), 1)
    assert.equal((await stored()).webSearch, true)
    await a.settings.takeOver(old({ webSearch: false }))
    assert.equal((await stored()).webSearch, false)
  })

  const none: [string, string | undefined][] = [
    ['none was noted', undefined],
    ['the noted text is not JSON', '{oops'],
    ['the noted text is not an object', '[1]'],
  ]
  for (const [name, baseline] of none)
    test(`nothing to compare with - ${name}: nothing is taken over, and the text is noted`, async () => {
      const { a, backend, stored } = await two()
      await move(backend, old({ webSearch: false, approvalMode: 'ask-all' }))
      if (baseline === undefined)
        await backend.call('kv.delete', { ns: 'settings', key: 'previous-window' })
      else await backend.call('kv.put', { ns: 'settings', key: 'previous-window', json: baseline })
      await a.load()
      // Chosen on the new side since the move, and looser than what the old window holds.
      await a.update({ webSearch: true, approvalMode: 'ask-writes' })
      const text = old({ webSearch: false, approvalMode: 'ask-all' })
      assert.equal(await a.settings.takeOver(text), undefined)
      assert.equal((await stored()).webSearch, true)
      assert.equal((await stored()).approvalMode, 'ask-writes')
      assert.equal(await noted(backend), text)
      // Compared with from then on.
      await a.settings.takeOver(old({ webSearch: false, approvalMode: 'ask-all', runJs: false }))
      assert.equal((await stored()).runJs, false)
      assert.equal((await stored()).webSearch, true)
    })

  test('a damaged text of the old window is nobody’s choice: nothing taken, nothing noted', async () => {
    const start = old({ webSearch: true, approvalMode: 'ask-writes' })
    const { a, backend, stored } = await moved(start)
    for (const text of ['{oops', '[1]', 'null', '"x"', ''])
      assert.equal(await a.settings.takeOver(text), undefined)
    assert.deepEqual(
      [(await stored()).webSearch, (await stored()).approvalMode, await noted(backend)],
      [true, 'ask-writes', start],
    )
  })

  test('a window with no settings yet: what it chooses later, and is stricter, is taken over', async () => {
    const { a, backend, stored } = await two()
    await a.load()
    await a.update({ webSearch: true, approvalMode: 'autopilot' })
    await a.settings.takeOver(null)
    assert.equal(await noted(backend), '{}')
    // It saves its settings, the whole of them: what is as by default is no choice.
    await a.settings.takeOver(old({ memory: false }))
    const now = await stored()
    assert.deepEqual([now.memory, now.webSearch, now.approvalMode], [false, true, 'autopilot'])
  })

  test('its settings taken away: the text noted before stays', async () => {
    const start = old({ webSearch: true })
    const { a, backend } = await moved(start)
    await a.settings.takeOver(null)
    assert.equal(await noted(backend), start)
  })
})

/** `localStorage`, for the pages of one test. */
const local = () => {
  const map = new Map<string, string>()
  return {
    map,
    get length() {
      return map.size
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  }
}

describe('a change not in the store yet, at a reload', () => {
  let dead = 0
  /**
   * The lock name of a page that will be gone: a dead page holds no lock, and here (Node 24 has
   * Web Locks) its write hangs holding one.
   */
  const gone = () => ({ dbName: `gone-${(dead += 1)}` })

  const device = () => {
    const backend = createMemoryBackend()
    const storage = local()
    /** A page: `dies` - nothing it writes to the store arrives. */
    const page = async (options: { dies?: boolean } = {}) => {
      const state = { dies: false }
      const settings = new PortSettings(
        {
          call: (op, args) =>
            op === 'kv.put' && state.dies ? new Promise(() => {}) : backend.call(op, args),
        },
        { unwritten: storage, ...(options.dies ? gone() : {}) },
      )
      await settings.load()
      state.dies = options.dies === true
      return settings
    }
    /** What the store itself holds. */
    const row = async () => {
      const s = new PortSettings(backend)
      await s.load()
      return s.read()
    }
    return { backend, storage, page, row }
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

  test('it is in the store before the next start reads them', async () => {
    const d = device()
    const a = await d.page({ dies: true })
    a.update({ approvalMode: 'read-only', thinking: 'high' })
    a.update({ runJs: false, skillsOff: ['docs'] })
    await settle()
    assert.equal((await d.row()).approvalMode, 'ask-writes', 'the write did arrive')
    const b = await d.page()
    for (const s of [b.read(), await d.row()]) {
      assert.equal(s.approvalMode, 'read-only')
      assert.equal(s.thinking, 'high')
      assert.equal(s.runJs, false)
      assert.deepEqual(s.skillsOff, ['docs'])
    }
    assert.equal(d.storage.map.size, 0)
  })

  test('a written change leaves nothing behind', async () => {
    const d = device()
    const a = await d.page()
    a.update({ approvalMode: 'read-only' })
    assert.equal(d.storage.map.size, 1)
    await a.flush()
    assert.equal(d.storage.map.size, 0)
  })

  test('nothing in it makes a permission looser than the store has it', async () => {
    const d = device()
    const first = await d.page()
    first.update({ agentPrefs: { maxToolCalls: 5 }, skillsOff: ['docs'] })
    await first.flush()
    const a = await d.page({ dies: true })
    a.update({
      approvalMode: 'autopilot',
      webSearch: true,
      agentPrefs: { maxToolCalls: 50, maxPlanSteps: 2 },
      skillsOff: [],
      appearance: 'glass',
    })
    await settle()
    const s = (await d.page()).read()
    assert.equal(s.approvalMode, 'ask-writes')
    assert.equal(s.webSearch, false)
    assert.deepEqual(s.agentPrefs, { maxToolCalls: 5, maxPlanSteps: 2 })
    assert.deepEqual(s.skillsOff, ['docs'])
    assert.equal(s.appearance, 'glass')
    assert.equal(d.storage.map.size, 0)
  })

  test('a later choice in another tab stays, whichever way it went', async () => {
    const d = device()
    const b = await d.page()
    const a = await d.page({ dies: true })
    a.update({ approvalMode: 'read-only', webSearch: false, runSql: false, language: 'ru' })
    await settle()
    // Chosen since in the other tab: there and back again is a choice too.
    b.update({ approvalMode: 'ask-all', language: 'en' })
    b.update({ runSql: false })
    b.update({ runSql: true })
    await b.flush()
    const s = (await d.page()).read()
    assert.equal(s.approvalMode, 'ask-all')
    assert.equal(s.language, 'en')
    assert.equal(s.runSql, true)
  })

  test('a row another writer has changed since keeps its choice; other fields are applied', async () => {
    const d = device()
    const a = await d.page({ dies: true })
    a.update({ approvalMode: 'read-only', runJs: false })
    await settle()
    // Not a page that says what it chose (a restore of the release before, a move).
    const other = new PortSettings(d.backend)
    await other.load()
    other.update({ approvalMode: 'ask-all' })
    await other.flush()
    const s = (await d.page()).read()
    assert.equal(s.approvalMode, 'ask-all')
    assert.equal(s.runJs, false)
  })

  test('the page died with one of two changes written: the second is applied', async () => {
    const d = device()
    const seed = await d.page()
    seed.update({ runSql: false })
    await seed.flush()
    let puts = 0
    const a = new PortSettings(
      {
        // The first write arrives and its answer never does; nothing after it is sent.
        call: (op, args) =>
          op !== 'kv.put'
            ? d.backend.call(op, args)
            : puts++ === 0
              ? d.backend.call(op, args).then(() => new Promise(() => {}))
              : new Promise(() => {}),
      },
      { unwritten: d.storage, ...gone() },
    )
    await a.load()
    a.update({ runSql: true })
    a.update({ runSql: false })
    await settle()
    assert.equal((await d.row()).runSql, true)
    assert.equal((await d.page()).read().runSql, false)
  })

  test('a start that cannot write it keeps it for the next', async () => {
    const d = device()
    const a = await d.page({ dies: true })
    a.update({ approvalMode: 'read-only' })
    await settle()
    const full = new PortSettings(
      {
        call: (op, args) =>
          op === 'kv.put' ? Promise.reject(new Error('full')) : d.backend.call(op, args),
      },
      { unwritten: d.storage },
    )
    await full.load()
    assert.equal(full.read().approvalMode, 'read-only')
    assert.equal(d.storage.map.size, 1)
    assert.equal((await d.page()).read().approvalMode, 'read-only')
    assert.equal(d.storage.map.size, 0)
  })

  test('a damaged entry is dropped and nothing else', async () => {
    const d = device()
    d.storage.setItem('agent-app:settings-unwritten:a', 'not json')
    d.storage.setItem('agent-app:settings-unwritten:b', '{"at":1,"fields":{"approvalMode":3}}')
    d.storage.setItem('agent-app:look', 'kept')
    assert.equal((await d.page()).read().approvalMode, 'ask-writes')
    assert.deepEqual([...d.storage.map.keys()], ['agent-app:look'])
  })
})
