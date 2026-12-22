// Holds `messages.patchChat` to `messages.saveChat`: two fresh stores are given the same random
// turns of one chat - messages added, rewritten, removed, cut off the end, regenerated, put between
// two, their references changed, another window writing in between - one saving by what changed
// (`patchChat`, the whole view when it answers `stale`), the other the whole view every time. After
// every turn every row of every table and the notices must be the same. Needs the test hooks
// (`clock.set`, `conformance.dump`, `conformance.drainNotices`); runs in Node and in a browser.

export interface IPatchEquivalence {
  // Turns saved by a patch, turns the patch answered `stale` and turns no patch could say.
  patched: number
  stale: number
  whole: number
  // The first difference, or nothing.
  failures: string[]
}

type Call = (op: string, args: Record<string, unknown>) => Promise<unknown>

interface Message {
  json: { id: string; role: string; content: string; startedAt: number }
  blobRefs: string[]
}

interface Read {
  changeSeq: number
  contentAt: number
  messages: Message[]
}

interface Answer {
  stale?: boolean
  chat: { changeSeq: number; contentAt: number } | null
  messages?: { msgId: string; json: Message['json'] }[]
}

const BLOBS = ['YWJj', 'ZGVm', 'Z2hp']

export const patchEquivalence = async (
  make: () => Promise<{ call: Call }> | { call: Call },
  seed: number,
  turns: number,
): Promise<IPatchEquivalence> => {
  let state = (seed % 2_147_483_646) + 1
  const next = (n: number): number => {
    state = (state * 48_271) % 2_147_483_647
    return state % n
  }
  const chance = (percent: number) => next(100) < percent

  const a = await make()
  const b = await make()
  const both = async (op: string, args: Record<string, unknown>): Promise<[unknown, unknown]> => [
    await a.call(op, args),
    await b.call(op, args),
  ]
  const out: IPatchEquivalence = { patched: 0, stale: 0, whole: 0, failures: [] }

  let now = 1000
  await both('clock.set', { now })
  const shas: string[] = []
  for (const data of BLOBS) {
    const [put] = await both('blobs.put', { data })
    shas.push((put as { sha256: string }).sha256)
  }

  let made = 0
  const message = (role = chance(50) ? 'user' : 'assistant'): Message => {
    made += 1
    return {
      json: { id: `m${made}`, role, content: `text ${made}`, startedAt: made * 10 },
      blobRefs: chance(20) ? [shas[next(shas.length)]!] : [],
    }
  }
  const wire = (m: Message) => ({
    json: m.json,
    ...(m.blobRefs.length > 0 ? { blobRefs: m.blobRefs } : {}),
  })
  let title = 'chat'
  let view: Message[] = Array.from({ length: next(8) }, () => message())

  // The whole view, as a window that read `read` saves it.
  const save = async (on: { call: Call }, read: Read | undefined, contentAt: number) => {
    const known = read ? new Set(read.messages.map((m) => m.json.id)) : new Set<string>()
    return (await on.call('messages.saveChat', {
      id: 'c',
      title,
      createdAt: 1000,
      contentAt,
      messages: view.map(wire),
      ...(read
        ? {
            base: {
              contentAt: read.contentAt,
              changeSeq: read.changeSeq,
              known: view.flatMap((m, i) => (known.has(m.json.id) ? [i] : [])),
            },
          }
        : {}),
    })) as Answer
  }
  // What the window holds after a whole save: the answer's messages, with the references the store
  // holds for them (a merge may keep the stored version of a message, references and all).
  const adopt = async (answer: Answer): Promise<Read> => {
    const dump = (await a.call('conformance.dump', { tables: ['blob_refs'] })) as {
      tables: { blob_refs: { sha256: string; refId: string }[] }
    }
    const messages = answer.messages!.map((m) => ({
      json: m.json,
      blobRefs: dump.tables.blob_refs.flatMap((r) =>
        r.refId === `c/${m.msgId}` ? [r.sha256] : [],
      ),
    }))
    view = [...messages]
    return { changeSeq: answer.chat!.changeSeq, contentAt: answer.chat!.contentAt, messages }
  }

  const first = await save(a, undefined, now)
  await save(b, undefined, now)
  let read = await adopt(first)

  for (let turn = 1; turn <= turns && out.failures.length === 0; turn += 1) {
    now += 100
    await both('clock.set', { now })
    const did: string[] = []

    // Another window writes: the next patch must find the chat saved since.
    let others = false
    if (chance(12) && read.messages.length > 0) {
      others = true
      const target = read.messages[next(read.messages.length)]!
      if (chance(50)) {
        did.push(`another window deletes ${target.json.id}`)
        const [gone] = await both('messages.delete', {
          chatId: 'c',
          msgId: target.json.id,
          contentAt: now,
        })
        others = (gone as { deleted: boolean }).deleted
      } else {
        did.push('another window saves a message')
        made += 1
        const theirs = { id: `o${made}`, role: 'user', content: 'theirs', startedAt: made * 10 }
        for (const on of [a, b]) {
          await on.call('messages.saveChat', {
            id: 'c',
            title,
            createdAt: 1000,
            contentAt: now,
            messages: [{ json: theirs }],
          })
        }
      }
    }

    // The turn.
    for (let k = next(3); k >= 0; k -= 1) {
      const at = view.length === 0 ? 0 : next(view.length)
      const kind = view.length === 0 ? 0 : next(10)
      if (kind === 0) {
        view.push(...Array.from({ length: 1 + next(3) }, () => message()))
        did.push('add')
      } else if (kind === 1) {
        const m = view[at]!
        view[at] = { ...m, json: { ...m.json, content: `${m.json.content}!` } }
        did.push(`rewrite ${m.json.id}`)
      } else if (kind === 2) {
        did.push(`remove ${view[at]!.json.id}`)
        view.splice(at, 1)
      } else if (kind === 3) {
        view.length = at
        did.push(`cut at ${at}`)
      } else if (kind === 4) {
        view[view.length - 1] = message('assistant')
        did.push('regenerate the last')
      } else if (kind === 5) {
        view.splice(at, 0, message())
        did.push(`insert at ${at}`)
      } else if (kind === 6) {
        const m = view[at]!
        const refs = m.blobRefs.length > 0 && chance(60) ? [] : [shas[next(shas.length)]!]
        view[at] = { ...m, blobRefs: refs }
        did.push(`references of ${m.json.id}`)
      } else if (kind === 7 && view.length > 1 && chance(30)) {
        const other = next(view.length)
        ;[view[at], view[other]] = [view[other]!, view[at]!]
        did.push(`swap ${at} and ${other}`)
      } else if (kind === 8) {
        title = chance(50) ? `chat ${turn}` : title
        did.push('title')
      } else did.push('nothing')
    }

    const contentAt = chance(15) ? 1000 : now
    // What the window says changed: what is new or rewritten, and some that is not.
    const was = new Map(read.messages.map((m, i) => [m.json.id, { m, i }]))
    let last = -1
    const ordered = view.every((m) => {
      const at = was.get(m.json.id)?.i
      if (at === undefined) return true
      const ok = at > last
      last = at
      return ok
    })
    let answer: Answer | undefined
    if (ordered) {
      const kept = new Set(view.map((m) => m.json.id))
      const put = view.flatMap((m, i) => {
        const old = was.get(m.json.id)?.m
        const changed =
          !old || JSON.stringify(wire(old)) !== JSON.stringify(wire(m)) || i >= view.length - 2
        return changed || chance(20)
          ? [{ ...wire(m), after: i === 0 ? null : view[i - 1]!.json.id }]
          : []
      })
      answer = (await a.call('messages.patchChat', {
        id: 'c',
        since: read.changeSeq,
        title,
        createdAt: 1000,
        contentAt,
        put,
        remove: [...was.keys()].filter((id) => !kept.has(id)),
      })) as Answer
    }
    const whole = await save(b, read, contentAt)
    const fail = (why: string) =>
      out.failures.push(`seed ${seed}, turn ${turn} (${did.join(', ')}): ${why}`)
    if (answer && !answer.stale) {
      if (others) fail('patched a chat another window had saved')
      out.patched += 1
      // The patch need not count the chat's messages (`messageCount` is optional); when it says a
      // number it is the whole save's.
      const header = (chat: object | null) => {
        const { messageCount: _, ...rest } = (chat ?? {}) as { messageCount?: number }
        return JSON.stringify(rest)
      }
      const count = (chat: object | null) =>
        (chat as { messageCount?: number } | null)?.messageCount
      if (
        header(answer.chat) !== header(whole.chat) ||
        (count(answer.chat) ?? count(whole.chat)) !== count(whole.chat)
      ) {
        fail(`header ${JSON.stringify(answer.chat)} not ${JSON.stringify(whole.chat)}`)
      }
      read = {
        changeSeq: answer.chat!.changeSeq,
        contentAt: answer.chat!.contentAt,
        messages: [...view],
      }
    } else {
      if (answer) {
        out.stale += 1
        if (!others) fail('stale, though nothing came in between')
      } else out.whole += 1
      read = await adopt(await save(a, read, contentAt))
    }

    const [da, db] = await both('conformance.dump', {})
    if (JSON.stringify(da) !== JSON.stringify(db)) {
      fail(`rows differ: ${JSON.stringify(da)} not ${JSON.stringify(db)}`)
    }
    const [na, nb] = await both('conformance.drainNotices', {})
    if (JSON.stringify(na) !== JSON.stringify(nb)) {
      fail(`notices ${JSON.stringify(na)} not ${JSON.stringify(nb)}`)
    }
  }
  return out
}
