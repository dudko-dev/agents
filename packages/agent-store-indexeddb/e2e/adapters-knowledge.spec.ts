// The search index with its vectors on the storage ports (`apps/app/src/storage/vectors.ts`)
// against the index's own database (`IdbKnowledgeStore`), in a real browser: the same calls go to
// the engine over each, and what it answers - hits, counts, the vectors read back, what one tab
// makes of what another did - is compared. Over the ports the documents and chunks have a
// database of their own (`agent-app-search`), as the move shuts the old one for good.
//
// The intended differences (each a line of the pull request; the unit tests of the app have them):
//  - vectors are kept by the hash of a chunk's text, one for a text in several places;
//  - the model already current keeps its vectors when it is set again (the old store cleared them);
//  - an index built again keeps its vectors (the old store's went with their chunks);
//  - vectors of text no document holds go at the end of a pass over every document, not with the text.
import type { Page } from '@playwright/test'
import { expect, test } from './helpers.ts'

const MODEL = 'google|gemini-embedding-001|768'
const OTHER = 'openai|text-embedding-3-small|768'
type Side = 'old' | 'port'

/** A tab's index: the engine over one side, with a toy embedder, as `globalThis.__k`. */
const setup = (page: Page, side: Side) =>
  page.evaluate(async (side) => {
    const disk =
      side === 'port'
        ? new __ad.IdbKnowledgeStore(() => {}, 'agent-app-search')
        : new __ad.IdbKnowledgeStore(() => {})
    const backend =
      side === 'port'
        ? await __ad.IndexedDbStorage.open('store-k', { broadcast: false })
        : undefined
    const store = backend ? new __ad.PortKnowledgeStore(disk, backend) : disk
    const engine = new __ad.KnowledgeEngine(store, { random: () => 0 })
    const toy = (text: string) =>
      [/pipe|payment/i, /compost|beds/i].map((re) => +re.test(text) + 0.05)
    const doc = (path: string, text: string, updatedAt = 1) => ({
      kind: 'file',
      key: `file:${path}`,
      sig: `${text.length}:${updatedAt}`,
      updatedAt,
      path,
      format: 'markdown',
      text,
    })
    const send = (model: string, items: any[]) =>
      engine.putVectors(
        model,
        items.map((i) => ({ id: i.id, hash: i.hash, vector: toy(i.text) })),
      )
    const embedAll = async (model: string) => {
      await engine.vectorModel(model)
      let sent = 0
      for (;;) {
        const items = await engine.pending(model, 32)
        if (!items.length) return sent
        sent += items.length
        await send(model, items)
      }
    }
    /** The vectors the store has, as the engine reads them. */
    const read = async () => {
      const out: string[] = []
      await store.eachVector((v: any) => out.push(`${v.id} ${v.model} ${[...v.v].join()}`))
      return out.sort()
    }
    /** "Search by meaning" turned off, as the page of this side does it. */
    const off = () => (backend ? __ad.forgetVectors(backend) : __ad.dropKnowledgeVectors())
    ;(globalThis as any).__k = { backend, store, engine, toy, doc, send, embedAll, read, off }
  }, side)

/** The databases of the side before, gone: each side starts from nothing. */
const wipe = (page: Page) =>
  page.evaluate(async () => {
    for (const name of ['agent-app-knowledge', 'agent-app-search', 'store-k'])
      await new Promise((resolve, reject) => {
        const request = indexedDB.deleteDatabase(name)
        request.onsuccess = resolve
        request.onerror = () => reject(request.error)
      })
  })

/** What the ports hold (port side only): how many vectors, and of which model. */
const holds = (page: Page) =>
  page.evaluate(async () => {
    const { backend } = (globalThis as any).__k
    const list = await backend.call('vectors.list', { limit: 500 })
    return { vectors: list.items.length, ...(await backend.call('vectors.model', {})) }
  })

test.describe('the index: the same calls, the same answers', () => {
  test('embedding, searching, changing, removing, another model, off', async ({ adapters }) => {
    const run = async (side: Side) => {
      await wipe(adapters)
      await setup(adapters, side)
      return adapters.evaluate(
        async ({ MODEL, OTHER }) => {
          const k = (globalThis as any).__k
          const said: unknown[] = []
          const note = async (label: string) => {
            const hits = await k.engine.search({
              kind: 'file',
              query: 'plumber invoice',
              limit: 8,
              semantic: { model: MODEL, vector: k.toy('pipe payment') },
            })
            // A second engine reads what is stored, as the next visit does.
            const next = new __ad.KnowledgeEngine(k.store)
            await next.open()
            said.push([label, k.engine.vectorStatus(), hits, next.vectorStatus(), await k.read()])
          }
          await k.engine.put(k.doc('/a.md', '# One\n\nA pipe payment.\n\n# Two\n\nCompost.\n'))
          await k.engine.put(k.doc('/b.md', 'Something else entirely.'))
          await k.embedAll(MODEL)
          await note('embedded')
          await k.engine.put(k.doc('/a.md', '# One\n\nA pipe payment.\n\n# Two\n\nChanged.\n', 2))
          await note('a part changed')
          await k.embedAll(MODEL)
          await k.engine.remove(['file:/b.md'])
          await note('a document removed')
          await k.engine.vectorModel(OTHER)
          await note('another model')
          await k.embedAll(OTHER)
          await note('embedded again')
          await k.engine.vectorModel(undefined)
          await note('off')
          return said
        },
        { MODEL, OTHER },
      )
    }
    const old = await run('old')
    const port = await run('port')
    expect(port).toEqual(old)
    // The script means something: vectors were read back, and a hit was found by meaning.
    expect(JSON.stringify(old)).toContain(`file:/a.md#0 ${MODEL} `)
    expect(JSON.stringify(old)).toContain('"match":"meaning"')
  })
})

test.describe('the first start on the ports, after the move', () => {
  test('the index is built again and no unchanged text is embedded again', async ({ adapters }) => {
    const docs = Array.from(
      { length: 40 },
      (_, i) => [`/d${i}.md`, `# Note ${i}\n\nA pipe payment, number ${i}.\n`] as const,
    )
    await wipe(adapters)
    await setup(adapters, 'old')
    const before = await adapters.evaluate(
      async ({ docs, MODEL }) => {
        const k = (globalThis as any).__k
        for (const [path, text] of docs) await k.engine.put(k.doc(path, text))
        return { sent: await k.embedAll(MODEL), vectors: await k.read() }
      },
      { docs, MODEL },
    )
    expect(before.sent).toBe(40)
    // The previous release's page goes before the move, as it does in the app.
    await adapters.reload()
    await adapters.waitForFunction(() => (globalThis as any).__ready === true)
    await adapters.evaluate(async () => {
      const backend = await __ad.IndexedDbStorage.open('store-k', { broadcast: false })
      await __ad.moveFromIdb({ backend, parseSkill: __ad.parseSkillMarkdown })
      await backend.close()
    })
    await setup(adapters, 'port')
    const after = await adapters.evaluate(
      async ({ docs, MODEL }) => {
        const k = (globalThis as any).__k
        // The previous release asks for the version it knows and is refused. This build's opener
        // opens the raised database as it is: the old data is still there.
        const previous = await __ad.outcome(
          () =>
            new Promise((resolve, reject) => {
              const r = indexedDB.open('agent-app-knowledge', 2)
              r.onsuccess = () => {
                r.result.close()
                resolve('opened')
              }
              r.onerror = () => reject(r.error)
            }),
        )
        const old = (await new __ad.IdbKnowledgeStore(() => {}).docs()).length
        // As the service: the model told when the index opens, then every document again.
        await k.engine.vectorModel(MODEL)
        for (const [path, text] of docs) await k.engine.put(k.doc(path, text))
        const status = k.engine.vectorStatus()
        const again = await k.embedAll(MODEL)
        const vectors = await k.read()
        const keys = docs.map(([path]) => `file:${path}`)
        const held = async () => (await k.backend.call('vectors.list', { limit: 500 })).items.length
        // The end of the pass takes nothing the documents hold.
        await k.engine.passed(keys)
        const swept = [await held()]
        await k.engine.put(k.doc('/d7.md', '# Note 7\n\nCompost instead.\n', 2))
        const changed = await k.embedAll(MODEL)
        swept.push(await held())
        await k.engine.passed(keys)
        swept.push(await held())
        return { previous, old, status, again, vectors, changed, swept }
      },
      { docs, MODEL },
    )
    expect(after.previous).toEqual({ error: 'VersionError' })
    expect(after.old).toBe(40)
    expect(after.status).toMatchObject({ embedded: 40, chunks: 40, pending: 0 })
    expect(after.again).toBe(0)
    // The very vectors, of the very chunks.
    expect(after.vectors).toEqual(before.vectors)
    expect(after.changed).toBe(1)
    // The text the change left behind goes with the pass it was part of.
    expect(after.swept).toEqual([40, 41, 40])
  })
})

test.describe('the vectors of text that left', () => {
  test('a second document of the same text, written by another tab, keeps the vector', async ({
    adapters,
    adaptersTab,
  }) => {
    await wipe(adapters)
    await setup(adapters, 'port')
    await adapters.evaluate(async (MODEL) => {
      const k = (globalThis as any).__k
      await k.engine.put(k.doc('/a.md', 'A pipe payment.'))
      await k.embedAll(MODEL)
    }, MODEL)
    const other = await adaptersTab()
    await setup(other, 'port')
    await other.evaluate(async () => {
      const k = (globalThis as any).__k
      await k.engine.put(k.doc('/copy.md', 'A pipe payment.'))
    })
    await adapters.evaluate(async () => {
      const k = (globalThis as any).__k
      await k.engine.remove(['file:/a.md'])
      await k.engine.passed([])
    })
    expect(await holds(adapters)).toMatchObject({ vectors: 1 })
    expect(await other.evaluate((MODEL) => (globalThis as any).__k.embedAll(MODEL), MODEL)).toBe(0)
    await other.evaluate(async () => {
      const k = (globalThis as any).__k
      await k.engine.remove(['file:/copy.md'])
      await k.engine.passed([])
    })
    expect(await holds(adapters)).toMatchObject({ vectors: 0 })
    await other.close()
  })

  test('a vector written while another tab sweeps is not swept', async ({ adapters }) => {
    await wipe(adapters)
    await setup(adapters, 'port')
    const left = await adapters.evaluate(async (model) => {
      const k = (globalThis as any).__k
      await k.engine.put(k.doc('/a.md', 'A pipe payment.'))
      await k.embedAll(model)
      // A sweep that has read the chunks and is held before it removes anything.
      let read!: () => void
      let go!: () => void
      const hasRead = new Promise<void>((resolve) => (read = resolve))
      const mayGo = new Promise<void>((resolve) => (go = resolve))
      const sweeper = new __ad.PortKnowledgeStore(
        new __ad.IdbKnowledgeStore(() => {}, 'agent-app-search'),
        {
          call: async (op: string, args: Record<string, unknown>) => {
            if (op === 'vectors.keep') {
              read()
              await mayGo
            }
            return k.backend.call(op, args)
          },
        },
      )
      const sweep = sweeper.keepIndexed(['file:/a.md'])
      await hasRead
      // Another worker: a new document and its vector, meanwhile.
      const writer = new __ad.KnowledgeEngine(
        new __ad.PortKnowledgeStore(
          new __ad.IdbKnowledgeStore(() => {}, 'agent-app-search'),
          k.backend,
        ),
      )
      await writer.put(k.doc('/b.md', 'Compost and beds.'))
      const [item] = await writer.pending(model, 8)
      const stored = writer.putVectors(model, [
        { id: item.id, hash: item.hash, vector: k.toy(item.text) },
      ])
      await new Promise((r) => setTimeout(r, 200))
      go()
      await Promise.all([sweep, stored])
      return (await k.backend.call('vectors.list', { limit: 10 })).items.length
    }, MODEL)
    expect(left).toBe(2)
  })

  test('asking the store what it can do leaves no row in it', async ({ adapters }) => {
    const out = await adapters.evaluate(async (model) => {
      // A store of its own, fresh, whose whole contents can be read.
      const backend = await __ad.ConformanceStore.open('store-probe')
      const dump = async () => JSON.stringify(await backend.call('conformance.dump', {}))
      const asked = async () => {
        const before = await dump()
        const store = new __ad.PortKnowledgeStore(
          new __ad.IdbKnowledgeStore(() => {}, 'agent-app-search'),
          backend,
        )
        const why = await store.unsupported()
        return { why: why ?? null, same: before === (await dump()) }
      }
      const empty = await asked()
      await backend.call('vectors.setModel', { model })
      await backend.call('vectors.put', {
        model,
        items: [{ textHash: 'h', dim: 1, vec: 'AACAPw==' }],
      })
      return { empty, full: await asked() }
    }, MODEL)
    expect(out).toEqual({ empty: { why: null, same: true }, full: { why: null, same: true } })
  })
})

test.describe('the index in two tabs', () => {
  /** A tab with two documents and both their chunks handed out, one vector stored. */
  const batchOut = async (a: Page, side: Side) => {
    await setup(a, side)
    await a.evaluate(async (MODEL) => {
      const k = (globalThis as any).__k
      await k.engine.put(k.doc('/a.md', 'A pipe payment.'))
      await k.engine.put(k.doc('/b.md', 'Compost and beds.'))
      await k.engine.vectorModel(MODEL)
      const [one, two] = await k.engine.pending(MODEL, 2)
      await k.send(MODEL, [one])
      ;(globalThis as any).__late = two
    }, MODEL)
  }
  const late = (a: Page) =>
    a.evaluate(async (MODEL) => {
      const k = (globalThis as any).__k
      const kept = await k.send(MODEL, [(globalThis as any).__late])
      return {
        kept,
        status: k.engine.vectorStatus(),
        pending: (await k.engine.pending(MODEL, 8)).length,
        stored: (await k.read()).length,
      }
    }, MODEL)

  for (const [what, act] of [
    ['turned off', () => (globalThis as any).__k.off()],
    [
      'moved to another model',
      async () => {
        await (globalThis as any).__k.engine.vectorModel('openai|text-embedding-3-small|768')
      },
    ],
  ] as const)
    test(`${what} in one tab while another has a batch out: the batch is not stored`, async ({
      adapters,
      adaptersTab,
    }) => {
      const out: Record<string, unknown> = {}
      for (const side of ['old', 'port'] as const) {
        await wipe(adapters)
        await batchOut(adapters, side)
        const other = await adaptersTab()
        await setup(other, side)
        await other.evaluate(act)
        out[side] = await late(adapters)
        if (side === 'port') expect(await holds(adapters)).toMatchObject({ vectors: 0 })
        await other.close()
      }
      expect(out.port).toEqual(out.old)
      expect(out.port).toMatchObject({ kept: 0, stored: 0 })
    })

  test('what the other tab’s worker made is taken from the store, not sent again', async ({
    adapters,
    adaptersTab,
  }) => {
    const out: Record<string, unknown> = {}
    for (const side of ['old', 'port'] as const) {
      await wipe(adapters)
      await setup(adapters, side)
      await adapters.evaluate(async (MODEL) => {
        const k = (globalThis as any).__k
        await k.engine.put(k.doc('/a.md', 'A pipe payment.'))
        await k.engine.put(k.doc('/b.md', 'Compost and beds.'))
        await k.engine.vectorModel(MODEL)
      }, MODEL)
      const other = await adaptersTab()
      await setup(other, side)
      const sent = await other.evaluate((MODEL) => (globalThis as any).__k.embedAll(MODEL), MODEL)
      expect(sent).toBe(2)
      out[side] = await adapters.evaluate(async (MODEL) => {
        const k = (globalThis as any).__k
        return {
          pending: (await k.engine.pending(MODEL, 8)).length,
          status: k.engine.vectorStatus(),
        }
      }, MODEL)
      await other.close()
    }
    expect(out.port).toEqual(out.old)
    expect(out.port).toMatchObject({ pending: 0, status: { embedded: 2 } })
  })

  test('turned off while another tab keeps writing: nothing comes back', async ({
    adapters,
    adaptersTab,
  }) => {
    for (const side of ['old', 'port'] as const) {
      await wipe(adapters)
      await setup(adapters, side)
      await adapters.evaluate(async (MODEL) => {
        const k = (globalThis as any).__k
        await k.engine.put(k.doc('/a.md', 'A pipe payment.'))
        await k.engine.vectorModel(MODEL)
      }, MODEL)
      const other = await adaptersTab()
      await setup(other, side)
      // One vector after the other, until twenty were refused.
      const writing = adapters.evaluate(async (MODEL) => {
        const k = (globalThis as any).__k
        let kept = 0
        let refused = 0
        for (let i = 0; refused < 20 && i < 20_000; i += 1) {
          const vector = {
            id: `file:/a.md#${i}`,
            doc: 'file:/a.md',
            model: MODEL,
            hash: `h${i}`,
            v: Float32Array.of(1, 0),
          }
          if (await k.store.putVectors(MODEL, [vector])) kept += 1
          else refused += 1
        }
        return { kept, refused }
      }, MODEL)
      await other.evaluate(async () => {
        const k = (globalThis as any).__k
        for (;;) {
          const written =
            k.backend === undefined
              ? (await k.store.vectorsOf(['file:/a.md#5'])).length
              : (await k.backend.call('vectors.list', { limit: 10 })).items.length
          if (written > 0) break
          await new Promise((r) => setTimeout(r, 1))
        }
        await k.off()
      })
      const { kept, refused } = await writing
      expect(refused, side).toBe(20)
      expect(kept, side).toBeGreaterThan(0)
      const left = await adapters.evaluate(async () => {
        const k = (globalThis as any).__k
        const ids = Array.from({ length: 2000 }, (_, i) => `file:/a.md#${i}`)
        return {
          model: (await k.store.vectorModel()) ?? null,
          stored:
            k.backend === undefined
              ? (await k.store.vectorsOf(ids)).length
              : (await k.backend.call('vectors.list', { limit: 500 })).items.length,
        }
      })
      expect(left, side).toEqual({ model: null, stored: 0 })
      await other.close()
    }
  })

  test('forget against the same model set again from another connection: no vector survives', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async (model) => {
      const open = () => __ad.IndexedDbStorage.open('store-k', { broadcast: false })
      const [a, b] = [await open(), await open()]
      const put = (hash: string) =>
        a.call('vectors.put', { model, items: [{ textHash: hash, dim: 1, vec: 'AACAPw==' }] })
      const seen = new Set<string | null>()
      const wrong: unknown[] = []
      for (let round = 0; round < 40; round += 1) {
        await a.call('vectors.setModel', { model })
        await put(`before-${round}`)
        const acts = [() => __ad.forgetVectors(b), () => a.call('vectors.setModel', { model })]
        if (round % 2) acts.reverse()
        await Promise.all(acts.map((act) => act()))
        const now = (await a.call('vectors.model', {})).model as string | null
        seen.add(now)
        const left = (await a.call('vectors.list', {})).items.length
        // A write after both: taken when the model was set again after the forget, else refused.
        const after = await put(`after-${round}`).then(
          () => 'taken',
          (e: { code?: string }) => e.code,
        )
        if (left !== 0 || after !== (now === null ? 'model_mismatch' : 'taken'))
          wrong.push({ round, now, left, after })
        await __ad.forgetVectors(a)
      }
      return { wrong, seen: [...seen].sort() }
    }, MODEL)
    expect(out.wrong).toEqual([])
    // Both orders happened.
    expect(out.seen).toEqual([MODEL, null].sort())
  })
})
