// The order of a start of a build with the storage switch (`src/switch/start.ts`), against a
// device of stand-ins: which side a page ends on, what is moved and when, the locks, and the three
// questions.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { StorageBackend } from '@dudko.dev/agent-store-indexeddb'
import {
  MoveDetached,
  MoveHalfMade,
  MoveNoRoom,
  MoveUnavailable,
  type MoveOptions,
} from '@dudko.dev/agent-store-indexeddb/move'
import type { Flag } from '../src/switch/decide.ts'
import type { OldFound } from '../src/switch/probe.ts'
import { takeSide, type Sides } from '../src/switch/sides.ts'
import { start, type Screen, type StartEnv, type Started } from '../src/switch/start.ts'

interface Device {
  flag: Flag
  /** The new store: its marker; null: it will not open. */
  store: { marker: boolean; rows: number } | null
  old: OldFound
  /** How many more looks find an answer being written. */
  answering: number
  /** How many more looks find an answer under the move's lock (after the wait outside it). */
  lateAnswer?: number
  /** What "Not now" left for the next load of this tab. */
  stayed?: boolean
  /** A move ran out of room on this device, and "Try again" was not pressed since. */
  ranOut?: boolean
  /** Another tab has the old data to itself: it is moving. */
  moving?: boolean
  /** What another tab's move leaves behind, once it has been waited for. */
  moved?: () => void
  /** This tab was reloaded once already after the old data was taken from under its move. */
  detached?: boolean
  /** A tab (not this one) is on the old data. */
  oldTab: boolean
  locks: boolean
  /** What the move throws, once it has been let past the locks. */
  fails?: () => Error
}

const PREVIOUS: OldFound = {
  data: { raised: false, previous: true, records: true },
  versions: { 'agent-app': 3 },
  left: true,
  halfMade: [],
}
const RAISED: OldFound = {
  data: { raised: true, previous: false, records: true },
  versions: { 'agent-app': 4 },
  left: true,
  halfMade: [],
}

const device = (given: Partial<Device> = {}): Device => ({
  flag: 'none',
  store: { marker: false, rows: 0 },
  old: PREVIOUS,
  answering: 0,
  oldTab: false,
  locks: true,
  ...given,
})

/** What a start did, in order. */
const env = (d: Device): { env: StartEnv; log: string[] } => {
  const log: string[] = []
  const backend = {} as StorageBackend
  let held = 0
  const it: StartEnv = {
    flag: {
      read: () => d.flag,
      write: (flag) => {
        if (d.flag !== flag) log.push(`flag ${flag}`)
        d.flag = flag
      },
    },
    openStore: async () => {
      if (!d.store) throw new Error('will not open')
      return backend
    },
    deleteStore: async () => {
      log.push('store deleted')
      d.store = { marker: false, rows: 0 }
    },
    isComplete: async () => d.store!.marker,
    markComplete: async () => {
      log.push('marker')
      d.store!.marker = true
    },
    probe: async () => d.old,
    newestOfOld: async () => 1234,
    raiseOld: async (versions) => {
      log.push(`old raised ${Object.entries(versions).map(([n, v]) => `${n}@${v}`)}`)
      d.old = RAISED
    },
    addOld: async (_backend, versions, seen) => {
      const names = Object.entries(versions).map(([n, v]) => `${n}@${v}`)
      log.push(`added ${names}${seen ? ` but what was seen at ${[...seen.keys()]}` : ''}`)
      return new Map([[String(names), 'as it was']])
    },
    move: async (options: Omit<MoveOptions, 'parseSkill'>) => {
      log.push('move')
      await options.freezeOldTabs!()
      log.push('raised')
      d.old = RAISED
      if (d.fails) throw d.fails()
      d.store!.marker = true
    },
    get hasLocks() {
      return d.locks
    },
    answerRunning: async () => d.answering-- > 0,
    holdOldData: async () => {
      log.push('old data held')
      held += 1
      return () => {
        log.push('old data let go')
        held -= 1
      }
    },
    takeOldData: async () => {
      if (d.oldTab || held > 0) return null
      log.push('old data taken')
      return () => log.push('old data given back')
    },
    alone: async (_waiting, act) => {
      log.push('alone')
      return act()
    },
    deleteEverything: async () => {
      log.push('delete everything')
    },
    sleep: async () => {},
    oldDataTaken: async () => d.moving === true,
    afterMove: async () => {
      d.moved?.()
      d.moved = undefined
    },
    // Timers are run by the test: what is set stays until it is.
    after: (_ms, act) => {
      const timer = setTimeout(act, 5)
      return () => clearTimeout(timer)
    },
    stay: {
      keep: () => {
        log.push('stay')
        d.stayed = true
      },
      take: () => {
        const was = d.stayed === true
        delete d.stayed
        return was
      },
    },
    ranOut: {
      read: () => d.ranOut === true,
      write: (on) => {
        d.ranOut = on
      },
    },
    once: () => {
      if (d.detached) return false
      d.detached = true
      return true
    },
    reload: () => log.push('reload'),
  }
  return { env: it, log }
}

/** A start, its screens, and the answers given to them. */
const run = async (
  d: Device,
  answers: Partial<Record<Screen['kind'], string>> = {},
): Promise<{ started: Started; log: string[]; screens: Screen['kind'][] }> => {
  const { env: it, log } = env(d)
  const screens: Screen['kind'][] = []
  const started = await start(it, (screen) => {
    if (screens.at(-1) !== screen.kind) screens.push(screen.kind)
    const answer = answers[screen.kind]
    if (answer === undefined) return
    if (screen.kind === 'waiting-run') queueMicrotask(screen.notNow)
    else if ('answer' in screen) queueMicrotask(() => screen.answer(answer as never))
  })
  return { started, log, screens }
}

const sideOf = (s: Started): string =>
  s.side === 'new' ? `new${s.restore ? ', restore' : ''}` : `old ${s.why ?? 'without a word'}`

describe('a start of a build with the storage switch', () => {
  test('a first start moves: the note before anything is raised, the lock around it', async () => {
    const out = await run(device())
    assert.equal(sideOf(out.started), 'new')
    assert.deepEqual(out.log, [
      'move',
      'old data taken',
      'flag moving',
      'raised',
      'flag moved',
      'old data given back',
    ])
    assert.deepEqual(out.screens, ['moving'])
  })

  test('a later start opens the new store and nothing else', async () => {
    const out = await run(device({ flag: 'moved', store: { marker: true, rows: 3 }, old: RAISED }))
    assert.equal(sideOf(out.started), 'new')
    assert.deepEqual(out.log, [])
    assert.deepEqual(out.screens, [])
  })

  test('old records are looked for only where the marker is not there', async () => {
    const asked = async (d: Device) => {
      const counts: boolean[] = []
      await startWith(d, (it) => {
        const probe = it.probe
        it.probe = (options) => {
          counts.push(options.countRecords)
          return probe(options)
        }
      })
      return new Set(counts)
    }
    const moved = device({ flag: 'moved', store: { marker: true, rows: 3 }, old: RAISED })
    assert.deepEqual(await asked(moved), new Set([false]))
    // The store lost: its old copy is what the question is about.
    assert.deepEqual(
      await asked(device({ flag: 'moved', store: { marker: false, rows: 0 }, old: RAISED })),
      new Set([true]),
    )
  })

  test('an answer being written is waited for, and a moment more for its chat', async () => {
    const out = await run(device({ answering: 3 }))
    assert.equal(sideOf(out.started), 'new')
    assert.deepEqual(out.screens, ['waiting-run', 'moving'])
    assert.equal(out.log.indexOf('move'), 0)
  })

  test('"Not now" while one is written: the old data, its lock held, nothing raised', async () => {
    const out = await run(device({ answering: 99 }), { 'waiting-run': 'not now' })
    assert.equal(sideOf(out.started), 'old without a word')
    assert.deepEqual(out.log, ['old data held'])
  })

  test('another tab on the old data: this one is too, and nothing is raised', async () => {
    const out = await run(device({ oldTab: true }))
    assert.equal(sideOf(out.started), 'old otherTab')
    assert.deepEqual(out.log, ['move', 'old data held'])
  })

  test('without Web Locks nothing is moved', async () => {
    const out = await run(device({ locks: false }))
    assert.equal(sideOf(out.started), 'old noLocks')
    assert.deepEqual(out.log, [])
  })

  for (const [why, error] of [
    ['noRoom', () => new MoveNoRoom('noRoom', { measured: 1, discarded: false })],
    ['noEstimate', () => new MoveNoRoom('noEstimate', { measured: 1, discarded: false })],
    ['ranOut', () => new MoveNoRoom('ranOut', { measured: 1, discarded: true })],
    ['noLocks', () => new MoveUnavailable('no locks')],
    ['failed', () => new Error('anything')],
  ] as const) {
    test(`a move that fails (${why}): the lock is given back before the old data asks for it`, async () => {
      const out = await run(device({ fails: error }))
      assert.equal(sideOf(out.started), `old ${why}`)
      assert.deepEqual(out.log.slice(-2), ['old data given back', 'old data held'])
    })
  }

  test('a move that ran out of room is not tried again by a start: said, on the old data', async () => {
    const d = device({
      fails: () => new MoveNoRoom('ranOut', { measured: 1, discarded: true }),
    })
    assert.equal(sideOf((await run(d)).started), 'old ranOut')
    delete d.fails
    const next = await run(d)
    assert.equal(sideOf(next.started), 'old ranOut')
    assert.deepEqual(next.log, ['old data held'])
    assert.deepEqual(next.screens, [])
    // "Try again" takes the note back: the next start moves, and leaves none behind.
    d.ranOut = false
    assert.equal(sideOf((await run(d)).started), 'new')
    assert.equal(d.ranOut, false)
  })

  for (const [why, error] of [
    ['noRoom', () => new MoveNoRoom('noRoom', { measured: 1, discarded: false })],
    ['failed', () => new Error('anything')],
  ] as const) {
    test(`a move that fails otherwise (${why}) is tried again by the next start`, async () => {
      const d = device({ fails: error })
      await run(d)
      delete d.fails
      assert.equal(sideOf((await run(d)).started), 'new')
    })
  }

  test('the old data after a failed move is opened as it was found, raised', async () => {
    const out = await run(device({ fails: () => new Error('x') }))
    assert.ok(out.started.side === 'old')
    assert.deepEqual(out.started.versions, { 'agent-app': 4 })
  })

  test('a move another tab ended while this one waited for the old data: the new store', async () => {
    const d = device({ locks: true, oldTab: true })
    const { env: it, log } = env(d)
    const hold = it.holdOldData
    it.holdOldData = async () => {
      const release = await hold()
      d.store!.marker = true
      d.old = RAISED
      return release
    }
    const started = await start(it, () => {})
    assert.equal(sideOf(started), 'new')
    assert.deepEqual(log.slice(-3), ['old data held', 'old data let go', 'flag moved'])
  })

  test('the store will not open before a move: the old data; after one: the error screen', async () => {
    const before = await run(device({ store: null }))
    assert.equal(sideOf(before.started), 'old wontOpen')

    const d = device({ flag: 'moved', store: null, old: RAISED })
    const { env: it, log } = env(d)
    let shown: Screen | undefined
    void start(it, (screen) => (shown = screen))
    await new Promise((resolve) => setTimeout(resolve, 10))
    assert.equal(shown?.kind, 'error')
    assert.ok(shown.kind === 'error')
    shown.retry()
    assert.deepEqual(log, ['reload'])
  })

  const gone = () =>
    device({
      flag: 'moved',
      old: { ...RAISED, data: { raised: true, previous: false, records: false } },
    })

  test('what was here is gone: start empty, or restore, and nothing is moved', async () => {
    for (const [answer, side] of [
      ['empty', 'new'],
      ['restore', 'new, restore'],
    ] as const) {
      const out = await run(gone(), { gone: answer })
      assert.equal(sideOf(out.started), side)
      assert.deepEqual(out.screens, ['gone'])
      assert.deepEqual(out.log, ['alone', 'marker'])
    }
  })

  test('an old copy is left: bring it back (the note stays until the marker), or start empty', async () => {
    const lost = () => device({ flag: 'moved', old: RAISED })
    const back = await run(lost(), { 'ask-copy': 'bring' })
    assert.equal(sideOf(back.started), 'new')
    assert.deepEqual(back.screens, ['ask-copy', 'moving'])
    assert.deepEqual(back.log, ['alone', 'move', 'old data taken', 'raised', 'old data given back'])

    const empty = await run(lost(), { 'ask-copy': 'empty' })
    assert.equal(sideOf(empty.started), 'new')
    assert.deepEqual(empty.log, ['alone', 'store deleted', 'marker'])
  })

  test('another version deleted everything: keep raises what was made anew, delete deletes', async () => {
    const wiped = () => device({ flag: 'moved', store: { marker: true, rows: 1 }, old: PREVIOUS })
    const kept = await run(wiped(), { 'ask-wiped': 'keep' })
    assert.equal(sideOf(kept.started), 'new')
    assert.deepEqual(kept.log, [
      'alone',
      'added agent-app@3',
      'old raised agent-app@3',
      'added agent-app@4 but what was seen at agent-app@3',
    ])

    const d = wiped()
    const { env: it, log } = env(d)
    void start(it, (screen) => {
      if (screen.kind === 'ask-wiped') screen.answer('delete')
    })
    await new Promise((resolve) => setTimeout(resolve, 10))
    assert.deepEqual(log, ['alone', 'delete everything'])
  })

  test('"Delete everything" from a screen that cannot delete it all yet: said, and asked again', async () => {
    const d = device({ flag: 'moved', store: null, old: RAISED })
    const { env: it, log } = env(d)
    it.deleteEverything = async (held) => {
      log.push('delete everything')
      held?.()
    }
    let shown: Screen | undefined
    void start(it, (screen) => (shown = screen))
    await new Promise((resolve) => setTimeout(resolve, 10))
    assert.ok(shown?.kind === 'error')
    shown.remove()
    const then = shown as Screen
    assert.ok(then.kind === 'delete-held', then.kind)
    then.retry()
    assert.deepEqual(log, ['delete everything', 'delete everything'])
  })

  test('a question another tab answered meanwhile: what it did stands', async () => {
    const d = device({ flag: 'moved', old: RAISED })
    const { env: it, log } = env(d)
    it.alone = async (_waiting, act) => {
      d.store!.marker = true
      return act()
    }
    const started = await start(it, (screen) => {
      if (screen.kind === 'ask-copy') screen.answer('empty')
    })
    assert.equal(sideOf(started), 'new')
    assert.deepEqual(log, [], 'nothing deleted')
  })
})

/** `takeSide` with stand-ins for what it sets up: what was asked of them, and the screens. */
const take = async (d: Device, failing?: 'ports' | 'old') => {
  const { env: it } = env(d)
  const asked: string[] = []
  const screens: Screen[] = []
  const stand = (side: 'ports' | 'old') => async () => {
    asked.push(side)
    if (side === failing) throw new Error('no')
  }
  const sides: Sides = { ports: stand('ports'), old: stand('old') }
  const taken = await Promise.race([
    takeSide(it, (screen) => screens.push(screen), sides),
    new Promise<'never'>((resolve) => setTimeout(() => resolve('never'), 200)),
  ])
  return { taken, asked, screens }
}

describe('the side the start chose, set up', () => {
  const quiet = async (run: () => Promise<void>) => {
    const error = console.error
    console.error = () => {}
    try {
      await run()
    } finally {
      console.error = error
    }
  }

  test('the ports are set up, and nothing of the old side', async () => {
    const out = await take(device())
    assert.deepEqual(out.taken, { restore: undefined })
    assert.deepEqual(out.asked, ['ports'])
  })

  test('the old side is set up with the reason it was stayed on', async () => {
    const out = await take(device({ locks: false }))
    assert.deepEqual(out.taken, { why: 'noLocks', old: true })
    assert.deepEqual(out.asked, ['old'])
  })

  test('the old side with nothing to say is still told as the old side', async () => {
    const out = await take(device({ stayed: true }))
    assert.deepEqual(out.taken, { why: undefined, old: true })
    assert.deepEqual(out.asked, ['old'])
  })

  test('a choice that throws: the error screen, never the app on the old side', () =>
    quiet(async () => {
      const out = await take(device(), 'ports')
      assert.equal(out.taken, 'never')
      assert.deepEqual(out.asked, ['ports'])
      assert.equal(out.screens.at(-1)?.kind, 'error')
    }))

  test('an old side that cannot be set up: the error screen', () =>
    quiet(async () => {
      const out = await take(device({ locks: false }), 'old')
      assert.equal(out.taken, 'never')
      assert.deepEqual(out.asked, ['old'])
      assert.equal(out.screens.at(-1)?.kind, 'error')
    }))

  test('a start that throws: the error screen, neither side', () =>
    quiet(async () => {
      const d = device()
      Object.defineProperty(d, 'flag', {
        get: () => {
          throw new Error('no')
        },
      })
      const out = await take(d)
      assert.equal(out.taken, 'never')
      assert.deepEqual(out.asked, [])
      assert.equal(out.screens.at(-1)?.kind, 'error')
    }))
})

/** A start over a stand-in changed for the test; 'never' where it ends on a screen. */
const startWith = async (
  d: Device,
  change: (it: StartEnv, log: string[]) => void,
  onScreen: (screen: Screen) => void = () => {},
) => {
  const { env: it, log } = env(d)
  change(it, log)
  const screens: Screen['kind'][] = []
  const started = await Promise.race([
    start(it, (screen) => {
      if (screens.at(-1) !== screen.kind) screens.push(screen.kind)
      onScreen(screen)
    }),
    new Promise<'never'>((resolve) => setTimeout(() => resolve('never'), 200)),
  ])
  return { started, log, screens }
}

const unreadable = (it: StartEnv) => {
  it.probe = async () => {
    throw new Error('cannot look')
  }
}

describe('what changes while a start runs', () => {
  test('an answer begun after the first look: looked for again under the lock', async () => {
    let looks = 0
    const out = await startWith(
      device(),
      (it) => (it.answerRunning = async () => ++looks >= 2),
      (screen) => {
        if (screen.kind === 'waiting-run') queueMicrotask(screen.notNow)
      },
    )
    assert.ok(out.screens.includes('waiting-run'))
    assert.equal(out.started !== 'never' && out.started.side, 'old')
    assert.ok(!out.log.includes('old data taken'), out.log.join())
    assert.ok(!out.log.includes('raised'), out.log.join())
  })

  test('the answer over: its chat is given time to be saved before the move', async () => {
    const out = await startWith(device({ answering: 1 }), (it, log) => {
      it.sleep = async (ms) => void log.push(`sleep ${ms}`)
    })
    const moved = out.log.indexOf('move')
    assert.ok(moved > 0, out.log.join())
    assert.ok(out.log.slice(0, moved).includes('sleep 3000'), out.log.join())
  })

  test('raised while the old side waited, and no new store: never the old data', async () => {
    let looks = 0
    const out = await startWith(device({ store: null }), (it) => {
      it.probe = async () => (++looks === 1 ? PREVIOUS : RAISED)
    })
    assert.equal(out.started, 'never')
    assert.equal(out.screens.at(-1), 'error')
  })

  test('old data that cannot be looked at: the marker alone decides', async () => {
    const complete = await startWith(device({ store: { marker: true, rows: 1 } }), unreadable)
    assert.equal(complete.started !== 'never' && complete.started.side, 'new')
    const lost = await startWith(device({ flag: 'moved' }), unreadable)
    assert.equal(lost.started, 'never')
    assert.equal(lost.screens.at(-1), 'error')
    const before = await startWith(device(), unreadable)
    assert.equal(before.started !== 'never' && before.started.side, 'old')
    assert.ok(!before.log.includes('move'), before.log.join())
  })
})

describe('the ways out, and what is never waited for inside the move', () => {
  const later = () => new Promise((resolve) => setTimeout(resolve, 60))

  test('an answer begun under the lock: waited for outside it, and the move made again', async () => {
    let looks = 0
    const out = await startWith(device(), (it, log) => {
      it.answerRunning = async () => {
        looks += 1
        // None at the first look; one under the lock; gone at the second look after it.
        return looks === 2 || looks === 3
      }
      const move = it.move
      it.move = async (options) => {
        try {
          await move(options)
        } finally {
          log.push('move lock given back')
        }
      }
    })
    assert.equal(out.started !== 'never' && out.started.side, 'new')
    const back = out.log.indexOf('move lock given back')
    assert.ok(back > 0, out.log.join())
    assert.ok(!out.log.slice(0, back).includes('old data taken'), out.log.join())
    assert.equal(out.log.filter((l) => l === 'move').length, 2, out.log.join())
  })

  test('behind another tab: "Not now" only while nothing moves, and not for ever asked', async () => {
    for (const moving of [false, true]) {
      const d = device({ moving })
      let shown: Screen | undefined
      let pressed = false
      const out = await startWith(
        d,
        (it) => {
          it.move = async (options) => {
            options.hooks!.onWaiting!()
            await later()
            throw new MoveUnavailable('over')
          }
        },
        (screen) => {
          shown = screen
          if (screen.kind === 'waiting-tab' && screen.notNow && !pressed) {
            pressed = true
            screen.notNow()
          }
        },
      )
      assert.equal(pressed, !moving, `moving: ${moving}`)
      assert.equal(out.log.includes('stay'), !moving, out.log.join())
      assert.equal(out.log.includes('reload'), !moving, out.log.join())
      assert.ok(shown)
    }
  })

  test('nothing is asked after the wait is over', async () => {
    let looks = 0
    await startWith(device(), (it) => {
      it.oldDataTaken = async () => {
        looks += 1
        return false
      }
      it.move = async (options) => {
        options.hooks!.onWaiting!()
        await later()
        await options.freezeOldTabs!()
      }
    })
    const at = looks
    assert.ok(at > 1)
    await later()
    assert.equal(looks, at)
  })

  test('an old tab that will not let go: said, with no way round it', async () => {
    let offered: boolean | undefined
    const out = await startWith(
      device(),
      (it) => {
        it.move = async (options) => {
          await options.freezeOldTabs!()
          options.hooks!.onBlocked!('agent-app')
          return new Promise(() => {})
        }
      },
      (screen) => {
        if (screen.kind === 'close-tabs') offered = 'notNow' in screen
      },
    )
    await later()
    assert.equal(out.started, 'never')
    assert.equal(offered, false)
    assert.ok(!out.log.includes('reload'), out.log.join())
  })

  test('an old tab that lets go: the move goes on', async () => {
    const out = await startWith(device(), (it) => {
      const move = it.move
      it.move = async (options) => {
        options.hooks!.onBlocked!('agent-app')
        options.hooks!.onUnblocked!('agent-app')
        await move(options)
      }
    })
    assert.equal(out.started !== 'never' && out.started.side, 'new')
    assert.deepEqual(out.screens, ['moving', 'close-tabs', 'moving'])
  })

  test("the screen is told how much of the move's work is done, and keeps it", async () => {
    const said: (number | undefined)[] = []
    await startWith(
      device(),
      (it) => {
        const move = it.move
        it.move = async (options) => {
          options.hooks!.onWork!(0.25)
          options.hooks!.onBlocked!('agent-app')
          options.hooks!.onUnblocked!('agent-app')
          options.hooks!.onWork!(0.5)
          await move(options)
        }
      },
      (screen) => {
        if (screen.kind === 'moving') said.push(screen.done)
      },
    )
    // What the fake move does after says `moving` once more: still at what was last told.
    assert.deepEqual(said, [0, 0.25, 0.25, 0.5, 0.5])
  })

  test('the old databases are slow to open while another tab moves them: said', async () => {
    for (const [moving, screens] of [
      [true, ['waiting-tab']],
      [false, []],
    ] as const) {
      const out = await startWith(
        device({ flag: 'moved', store: { marker: true, rows: 1 }, old: RAISED, moving }),
        (it) => {
          const probe = it.probe
          it.probe = async (options) => {
            await later()
            await later()
            return probe(options)
          }
        },
      )
      assert.equal(out.started !== 'never' && out.started.side, 'new')
      assert.deepEqual(out.screens, screens)
    }
  })

  test('the load after "Not now": the data as it is, nothing moved; the one after moves', async () => {
    const d = device({ stayed: true })
    const first = await run(d)
    assert.equal(sideOf(first.started), 'old without a word')
    assert.deepEqual(first.log, ['old data held'])
    const next = await run(d)
    assert.equal(sideOf(next.started), 'new')
  })

  test('"Not now" left over, and the move meanwhile made: the new store', async () => {
    const out = await run(
      device({ stayed: true, flag: 'moved', store: { marker: true, rows: 1 }, old: RAISED }),
    )
    assert.equal(sideOf(out.started), 'new')
  })

  test('the old data deleted under the move: the page starts over, once', async () => {
    const fails = () => new MoveDetached('agent-app')
    const d = device({ fails })
    const { env: it, log } = env(d)
    void start(it, () => {})
    await later()
    assert.equal(log.at(-1), 'reload', log.join())
    assert.ok(!log.includes('old data held'), log.join())

    d.old = PREVIOUS
    const again = await run(d)
    assert.equal(sideOf(again.started), 'old failed')
  })

  test('a half-made database is made whole before anything is decided', async () => {
    const d = device({ old: { ...RAISED, halfMade: ['agent-app'] } })
    const out = await startWith(d, (it, log) => {
      const raise = it.raiseOld
      it.raiseOld = async (versions) => {
        await raise(versions)
        log.push('mended')
      }
    })
    assert.equal(out.log[0], 'alone', out.log.join())
    assert.equal(out.log[1], 'old raised agent-app@4', out.log.join())
    assert.ok(out.log.indexOf('mended') < out.log.indexOf('move'), out.log.join())
  })

  test('a half-made database with records: neither side, and said so', async () => {
    const d = device({ fails: () => new MoveHalfMade('agent-app', ['keys']) })
    const { env: it, log } = env(d)
    const screens: Screen[] = []
    const error = console.error
    console.error = () => {}
    try {
      void takeSide(it, (screen) => screens.push(screen), {
        ports: async () => {},
        old: async () => void log.push('the old side set up'),
      })
      await later()
    } finally {
      console.error = error
    }
    const last = screens.at(-1)!
    assert.ok(last.kind === 'error' && last.halfMade === true, last.kind)
    assert.ok(!log.includes('the old side set up'), log.join())
    assert.ok(!log.includes('old data held'), log.join())
  })

  test('"keep": what an old tab wrote is added before its database is raised, and after', async () => {
    const d = device({
      flag: 'moved',
      store: { marker: true, rows: 1 },
      old: { ...PREVIOUS, versions: { 'agent-app': 3, 'agent-app-chats': 2 } },
    })
    const out = await run(d, { 'ask-wiped': 'keep' })
    assert.equal(sideOf(out.started), 'new')
    assert.deepEqual(out.log, [
      'alone',
      'added agent-app@3',
      'old raised agent-app@3,agent-app-chats@2',
      // The second look is given the first one's: what was deleted meanwhile stays deleted.
      'added agent-app@4 but what was seen at agent-app@3',
    ])
  })

  test('"keep" goes by what the look under the lock finds, not the one before the question', async () => {
    const d = device({ flag: 'moved', store: { marker: true, rows: 1 }, old: PREVIOUS })
    const out = await startWith(
      d,
      () => {},
      (screen) => {
        if (screen.kind !== 'ask-wiped') return
        d.old = { ...PREVIOUS, versions: { 'agent-app': 3, 'agent-app-memory': 1 } }
        screen.answer('keep')
      },
    )
    assert.ok(out.log.includes('old raised agent-app@3,agent-app-memory@1'), out.log.join())
    assert.ok(out.log.includes('added agent-app@3,agent-app-memory@1'), out.log.join())
  })

  test('two tabs started together: nothing is asked on a look made in the middle of a move', async () => {
    // Another tab of this version is moving an empty device: the databases are raised and the
    // note was not there yet when this one read it.
    const half: OldFound = {
      data: { raised: true, previous: false, records: false },
      versions: { 'agent-app': 4 },
      left: false,
      halfMade: [],
    }
    for (const store of [{ marker: false, rows: 0 }, null]) {
      const d = device({ store: { marker: false, rows: 0 }, old: half })
      if (!store) d.store = null
      d.moved = () => {
        d.store = { marker: true, rows: 0 }
        d.flag = 'moved'
      }
      const { env: it, log } = env(d)
      const shown: Screen['kind'][] = []
      const out = await start(it, (screen) => shown.push(screen.kind))
      assert.equal(out.side, 'new')
      assert.deepEqual(shown, [], `asked: ${shown.join()}`)
      assert.ok(!log.includes('move'), log.join())
    }
  })
})
