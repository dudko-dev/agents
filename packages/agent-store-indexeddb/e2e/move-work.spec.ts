// What a progress bar is given: the work done over all the passes of a move - planned, written,
// read back, looked at once more - not the records written of one store.
import { expect, test } from './helpers.ts'

test('the work done is said as it is done: from the first pass, never back, 1 at the end', async ({
  lab,
}) => {
  await lab.evaluate(async () => {
    await __old.seed()
    // Six files of 2 MB each, as the release before wrote them.
    const content = btoa('0123456789abcdefghijklmn'.repeat(1000)).repeat(64)
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('agent-app-files')
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    await new Promise<void>((resolve, reject) => {
      const t = db.transaction('files', 'readwrite')
      for (let i = 0; i < 6; i += 1) {
        const path = `/big-${i}.bin`
        t.objectStore('files').put(
          { path, content, encoding: 'base64', updatedAt: 500 + i },
          `default:${path}`,
        )
      }
      t.oncomplete = () => resolve()
      t.onerror = () => reject(t.error)
    })
    db.close()
  })
  const got = await lab.evaluate(async () => {
    const said: number[] = []
    let atFirstWrite: number | undefined
    let interrupted = false
    const run = async (stop: boolean) => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      said.length = 0
      await __lib.move.moveFromIdb({
        backend,
        parseSkill: __old.parseSkillMarkdown,
        hooks: {
          onWork: (fraction: number) => said.push(fraction),
          onProgress: (p: any) => {
            atFirstWrite ??= said.at(-1) ?? 0
            // Cut short half way through the files.
            if (stop && p.store === 'agent-app-files.files' && p.done === 4) {
              interrupted = true
              throw new Error('stop')
            }
          },
        },
      })
    }
    await run(true).catch(() => {})
    const cut = [...said]
    await run(false)
    return { cut, again: [...said], atFirstWrite, interrupted }
  })
  expect(got.interrupted).toBe(true)
  // Something was said before the first record was written: planning counts.
  expect(got.atFirstWrite).toBeGreaterThan(0)
  for (const said of [got.cut, got.again]) {
    expect(said.every((v, i) => v > (said[i - 1] ?? 0))).toBe(true)
  }
  expect(Math.max(...got.cut)).toBeLessThan(1)
  expect(got.again.at(-1)).toBe(1)
  expect(got.again.filter((v) => v >= 1)).toHaveLength(1)
  // No pass of any store is a leap or a long stand: the files are most of what there is here.
  const steps = got.again.map((v, i) => v - (got.again[i - 1] ?? 0))
  expect(Math.max(...steps)).toBeLessThan(0.2)
  expect(got.again.length).toBeGreaterThan(20)
})
