// Several chats answered at once: what the app keeps on its side. The work that goes on in the
// page (`state/work.ts`), a server's questions by chat, and the lock a conversation by voice holds.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { marksWithQuestions, questionsOf, type RunQuestion } from '../src/agent/runs.ts'
import { askToEnd, isWorking, registerWork, saveWork, stopWork, until } from '../src/state/work.ts'
import { answerRunning, holdAsAnswer } from '../src/switch/locks.ts'

const question = (id: string, sessionId?: string): RunQuestion =>
  ({
    id,
    server: 'docs',
    message: `ask ${id}`,
    ...(sessionId ? { sessionId, runId: `run-${id}` } : {}),
  }) as RunQuestion

describe("a server's questions, by the chat whose run asked", () => {
  const all = [question('1', 'a'), question('2', 'b'), question('3')]

  test('a chat shows its own and those of no run, without the ids they were told apart by', () => {
    assert.deepEqual(questionsOf(all, 'a'), [
      { id: '1', server: 'docs', message: 'ask 1' },
      { id: '3', server: 'docs', message: 'ask 3' },
    ])
    assert.deepEqual(
      questionsOf(all, 'c').map((q) => q.id),
      ['3'],
    )
  })

  test('a chat not shown that is asked waits for the person', () => {
    const chats = { a: 'working', b: 'unseen', c: 'working' }
    assert.deepEqual(marksWithQuestions(chats, all), { a: 'waiting', b: 'unseen', c: 'working' })
  })

  // (The card itself is kept from another chat twice: by this filter, and by the component, by
  // run. A browser test sees either one; the filter alone shows a helper's question, asked under
  // a run of its own, in its chat.)
  test('the chat shown is given the questions of its own chat', () => {
    const route = readFileSync(new URL('../src/ui/ChatRoute.tsx', import.meta.url), 'utf8')
    assert.match(route, /questionsOf\(mcp\.elicitations, agent\.sessionId\)/)
    assert.match(route, /elicitations=\{questions\}/)
  })

  test('nobody asked: the marks as they are, the same object', () => {
    const chats = { c: 'working' }
    assert.equal(marksWithQuestions(chats, all), chats)
    assert.equal(marksWithQuestions(chats, [question('3')]), chats)
  })
})

describe('the work that goes on in the page', () => {
  const work = (working: boolean) => {
    const it = {
      busy: working,
      stops: 0,
      working: () => it.busy,
      stop: async () => {
        it.stops += 1
        it.busy = false
      },
    }
    return it
  }

  test('is asked of every part, and ending it ends them all', async () => {
    const chats = work(false)
    const voice = work(false)
    const offs = [registerWork(chats), registerWork(voice)]
    assert.equal(isWorking(), false)
    voice.busy = true
    assert.equal(isWorking(), true)
    chats.busy = true
    await stopWork()
    assert.deepEqual([chats.stops, voice.stops, isWorking()], [1, 1, false])
    for (const off of offs) off()
    voice.busy = true
    assert.equal(isWorking(), false, 'a part that is gone is not asked')
  })

  test('saving what goes on asks every part, and stops nothing', async (t) => {
    t.mock.method(console, 'error', () => {})
    let saves = 0
    const chats = { ...work(true), save: async () => (saves += 1) }
    const offs = [
      registerWork(chats),
      registerWork(work(true)),
      registerWork({ ...work(true), save: () => Promise.reject(new Error('no room')) }),
    ]
    await saveWork()
    assert.deepEqual([saves, chats.stops, isWorking()], [1, 0, true])
    for (const off of offs) off()
  })

  test('one part that fails to stop does not keep the others going', async (t) => {
    t.mock.method(console, 'error', () => {})
    const other = work(true)
    const offs = [
      registerWork({ working: () => false, stop: () => Promise.reject(new Error('no')) }),
      registerWork(other),
    ]
    await stopWork()
    assert.equal(other.stops, 1)
    for (const off of offs) off()
  })

  test('nothing going on: the question of the act alone, or none', () => {
    const asked: string[] = []
    const no = (text: string) => {
      asked.push(text)
      return false
    }
    assert.equal(askToEnd(undefined, 'stops', no), true)
    assert.equal(askToEnd('Remove?', 'stops', no), false)
    assert.deepEqual(asked, ['Remove?'])
  })

  test('something going on: the note is under the question, or is the question', () => {
    const off = registerWork(work(true))
    const asked: string[] = []
    const yes = (text: string) => {
      asked.push(text)
      return true
    }
    assert.equal(askToEnd('Remove?', 'stops', yes), true)
    assert.equal(askToEnd(undefined, 'stops', yes), true)
    assert.equal(
      askToEnd(undefined, 'stops', () => false),
      false,
    )
    assert.deepEqual(asked, ['Remove?\n\nstops', 'stops'])
    off()
  })

  test('until waits for what it is told, and gives up', async () => {
    let done = false
    setTimeout(() => (done = true), 40)
    assert.equal(await until(() => done, 5_000), true)
    assert.equal(await until(() => false, 40), false)
  })
})

/** Locks nobody waits for, as far as `holdAsAnswer` and `answerRunning` use them (Node 22 has none). */
const fakeLocks = (): LockManager => {
  const held = new Set<{ name: string; mode: string }>()
  return {
    request: async (name: string, work: () => Promise<unknown>) => {
      const lock = { name, mode: 'exclusive' }
      held.add(lock)
      try {
        return await work()
      } finally {
        held.delete(lock)
      }
    },
    query: async () => ({ held: [...held], pending: [] }),
  } as unknown as LockManager
}

test('a conversation by voice holds a lock a move of the storage waits for', async () => {
  const locks = fakeLocks()
  assert.equal(await answerRunning(locks), false)
  const release = holdAsAnswer(locks)
  const second = holdAsAnswer(locks)
  await until(() => true)
  assert.equal(await answerRunning(locks), true)
  release()
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(await answerRunning(locks), true, 'the other goes on')
  second()
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(await answerRunning(locks), false)
  assert.doesNotThrow(() => holdAsAnswer(undefined)())
})
