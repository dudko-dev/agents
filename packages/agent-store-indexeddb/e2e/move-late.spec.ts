// The old data written to AFTER the move has moved it: what a previous-release tab can still do once
// the databases are bumped. The bump shuts the previous release out of what it opens WITH a version;
// it does not shut it out of an `indexedDB.open(name)` with none (the app's `dropKnowledgeVectors`
// is one: it opens "the database as it is", at the bumped version) nor out of localStorage.
//
// So before `@complete` the move looks at every old store once more (src/move/engine.ts, "the last
// look"): a store that is not what was moved is moved again, and the look repeats; what still
// changes at the last look is NOT complete (`MoveUnsettled`).
//
// The oracle of every test: the same old data, moved from nothing by a second move into a new
// store, gives exactly the rows - and the same fingerprint - the first move ended with.
import { expect, test } from './helpers.ts'

const WANT = {
  sessions: ['chat-1', 'chat-big', 'empty', 'late-1'],
  runs: ['run-live', 'run-done', 'run-late-1'],
  kv: [
    'models',
    'settings',
    'lesson-undo',
    'legacy.agent-app-chats.chats',
    'legacy.agent-app-files.files',
    'legacy.agent-app-skills.files',
    'legacy.agent-app-lessons.files',
    'legacy.agent-app-voices.clips',
    'legacy.agent-app.sessions',
    'legacy.agent-app.runs',
    'legacy.agent-app.files',
    'legacy.agent-app-memory.facts',
    'legacy.agent-app-models.models',
    'legacy.agent-app-knowledge.vectors',
    'legacy.localStorage.settings',
  ],
  files: ['workspace', 'voices', 'core'],
}

/** Every step of the move, in order: the kind of source each reads is the one written to late. */
const STEPS = [
  'agent-app-chats.chats',
  'agent-app.sessions',
  'agent-app.runs',
  'agent-app-files.files',
  'agent-app.files',
  'agent-app-skills.files',
  'agent-app-lessons.files',
  'agent-app-memory.facts',
  'agent-app-models.models',
  'agent-app-voices.clips',
  'agent-app-knowledge.vectors',
  'localStorage.settings',
]

test.describe('a previous-release tab writes after a store was moved', () => {
  for (const step of STEPS) {
    // The two kinds of source a previous-release tab can really still write to are the app's own
    // modules: the unversioned open of the vectors (`dropKnowledgeVectors`) and the settings
    // (`updateSettings`, localStorage). Every other store gets the same thing from a raw open with
    // no version: any code of the previous release that opens one that way.
    const how =
      step === 'agent-app-knowledge.vectors'
        ? 'the app\'s own dropKnowledgeVectors ("Search by meaning" turned off)'
        : step === 'localStorage.settings'
          ? "the app's own updateSettings (localStorage)"
          : 'an open with no version'
    test(`${step}: ${how}: moved again, and the result is the one a clean move gives`, async ({
      lab,
      labTab,
    }) => {
      await lab.evaluate(() => __old.seed())
      const other = await labTab()
      // The move runs in one tab and is held right after the store is saved as done...
      await lab.evaluate(async (step) => {
        const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
        const held = __lib.gate(
          backend,
          (op: string, a: any) =>
            op === 'importState.set' && a.store === `idb:${step}` && a.done === true,
        )
        Object.assign(globalThis, {
          __held: held,
          __running: __lib.move.moveFromIdb({
            backend: held.backend,
            parseSkill: __old.parseSkillMarkdown,
          }),
        })
        await held.reached
      }, step)
      // ...an old tab that is not shut out writes to what was just moved...
      await other.evaluate(async (step) => {
        if (step === 'agent-app-knowledge.vectors') await __old.oldTab.dropVectors()
        else if (step === 'localStorage.settings')
          __old.oldTab.changeSettings({ appearance: 'paper' })
        else await __old.oldTab.write(step, 1)
      }, step)
      // ...and the move goes on.
      const out = await lab.evaluate(async (want) => {
        ;(globalThis as any).__held.release()
        const report = await (globalThis as any).__running
        const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
        const first = {
          snap: await __lib.snapshot(backend, want),
          complete: await __lib.move.readCompleted(backend),
        }
        // The oracle: the old data as it is now, moved from nothing into a new store.
        await backend.close()
        await __lib.IndexedDbStorage.deleteDatabase('agent-app-store')
        const fresh = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
        await __lib.move.moveFromIdb({ backend: fresh, parseSkill: __old.parseSkillMarkdown })
        const clean = {
          snap: await __lib.snapshot(fresh, want),
          complete: await __lib.move.readCompleted(fresh),
        }
        return { report, first, clean }
      }, WANT)

      const moved = out.report.stores.find((s: any) => s.store === step)
      expect(moved.notes.join('\n'), step).toMatch(/changed after it was moved: moved again/)
      expect(moved.sourceCount).toBe(moved.targetCount)
      expect(moved.sourceHash).toBe(moved.targetHash)
      expect(out.first.complete.fingerprint).toMatch(/^[0-9a-f]{64}$/)
      expect(out.first.complete.fingerprint).toBe(out.clean.complete.fingerprint)
      if (step === 'agent-app-knowledge.vectors') {
        // The one thing a clean move gives and this does not: the index's model NAME. The old
        // index forgot its model when the vectors were dropped; the move does not call
        // `vectors.forget` yet (`vectors.setModel` takes a name, `vectors.clear` keeps it), so the
        // new store holds the name with no vector. The app sets the model again when the setting
        // goes on: the same name keeps the (no) vectors, another clears them. Everything else is
        // equal.
        expect(out.first.snap.vectors.items).toEqual([])
        expect(out.first.snap.vectors.model).toEqual({ model: 'embed-small' })
        expect(out.clean.snap.vectors.model).toEqual({ model: null })
        out.first.snap.vectors.model = out.clean.snap.vectors.model
      }
      expect(out.first.snap).toEqual(out.clean.snap)
    })
  }

  test('the real dropKnowledgeVectors leaves no vector in the new store (the model name stays, with none)', async ({
    lab,
    labTab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const other = await labTab()
    await lab.evaluate(async () => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      const held = __lib.gate(
        backend,
        (op: string, a: any) =>
          op === 'importState.set' &&
          a.store === 'idb:agent-app-knowledge.vectors' &&
          a.done === true,
      )
      Object.assign(globalThis, {
        __held: held,
        __backend: backend,
        __running: __lib.move.moveFromIdb({
          backend: held.backend,
          parseSkill: __old.parseSkillMarkdown,
        }),
      })
      await held.reached
    })
    // The new store has the five vectors by now, and the index's model.
    const before = await lab.evaluate(async () => ({
      items: ((await (globalThis as any).__backend.call('vectors.list', {})) as any).items.length,
      model: await (globalThis as any).__backend.call('vectors.model', {}),
    }))
    // Four vectors of the model; two of them are one text (one hash), so three.
    expect(before.items).toBe(3)
    expect(before.model).toEqual({ model: 'embed-small' })
    await other.evaluate(() => __old.oldTab.dropVectors())
    const after = await lab.evaluate(async () => {
      ;(globalThis as any).__held.release()
      await (globalThis as any).__running
      const backend = (globalThis as any).__backend
      return {
        items: ((await backend.call('vectors.list', {})) as any).items.length,
        model: await backend.call('vectors.model', {}),
        complete: await __lib.move.isMoveComplete(backend),
      }
    })
    expect(after.complete).toBe(true)
    expect(after.items).toBe(0)
    // The name stays (the move does not unset it yet); with no vector it changes nothing.
    expect(after.model).toEqual({ model: 'embed-small' })
  })
})

test.describe('the old data that does not stop changing', () => {
  test('every look finds a change: the move is NOT complete, writes no marker, and the next call finishes it', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(async (want) => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      // An old tab that writes to the memory after EVERY time the store was saved as done.
      let writes = 0
      const racing = {
        call: async (op: string, args: any) => {
          const out = await backend.call(op, args)
          if (
            op === 'importState.set' &&
            args.store === 'idb:agent-app-memory.facts' &&
            args.done === true
          ) {
            writes += 1
            await __old.oldTab.write('agent-app-memory.facts', writes)
          }
          return out
        },
      }
      const failed = await __lib.t.attempt(() =>
        __lib.move.moveFromIdb({
          backend: racing,
          parseSkill: __old.parseSkillMarkdown,
          looks: 3,
        }),
      )
      const after = {
        complete: await __lib.move.readCompleted(backend),
        facts: ((await backend.call('memory.list', {})) as any).items.length,
      }
      // The old tab has stopped: the next call looks again, and is done.
      const report = await __lib.move.moveFromIdb({ backend, parseSkill: __old.parseSkillMarkdown })
      return {
        failed,
        writes,
        after,
        report,
        complete: await __lib.move.readCompleted(backend),
        snap: await __lib.snapshot(backend, want),
      }
    }, WANT)

    // The error is a named one, with what it saw and the report so far.
    expect(out.failed.error.name).toBe('MoveUnsettled')
    expect(out.failed.error.message).toMatch(/kept changing/)
    expect(out.failed.error.message).toMatch(/agent-app-memory\.facts/)
    // One write after the first pass, one after each of the two re-moves the looks made.
    expect(out.writes).toBe(3)
    expect(out.after.complete).toBeNull()
    // What was moved stands (not rolled back): 2 seeded facts and the writes seen so far.
    expect(out.after.facts).toBeGreaterThanOrEqual(2 + 2)
    // The next call: nothing writes any more, the move is done, with every fact there.
    expect(out.report.alreadyComplete).toBe(false)
    expect(out.complete.fingerprint).toMatch(/^[0-9a-f]{64}$/)
    expect(out.snap.memory.length).toBe(2 + 3)
  })

  test('a store that changed once is moved again, and the next look - the last one allowed - is clean', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(async () => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      let writes = 0
      const racing = {
        call: async (op: string, args: any) => {
          const out = await backend.call(op, args)
          if (
            op === 'importState.set' &&
            args.store === 'idb:agent-app-memory.facts' &&
            args.done === true &&
            writes < 1
          ) {
            writes += 1
            await __old.oldTab.write('agent-app-memory.facts', writes)
          }
          return out
        },
      }
      const report = await __lib.move.moveFromIdb({
        backend: racing,
        parseSkill: __old.parseSkillMarkdown,
        looks: 2,
      })
      return {
        facts: report.stores.find((s: any) => s.store === 'agent-app-memory.facts'),
        complete: await __lib.move.isMoveComplete(backend),
      }
    })
    // A change is found at the first look, the store moved again, and the second look is clean.
    expect(out.complete).toBe(true)
    expect(out.facts.records).toBe(3)
    expect(out.facts.sourceHash).toBe(out.facts.targetHash)
  })
})
