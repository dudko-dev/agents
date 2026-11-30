// counter.ts' storage over node:sqlite (the alarms recorded), and the counters as the Worker
// reaches them (`take` / `once`) on a clock the test moves.
import { DatabaseSync } from 'node:sqlite'
import { releaseCount, seeOnce, takeCount, type ICounterStorage } from '../../src/counter.ts'

export const memoryCounter = (): ICounterStorage & { alarms: number[]; cleared: number } => {
  const db = new DatabaseSync(':memory:')
  const st = {
    alarms: [] as number[],
    cleared: 0,
    sql: {
      exec: <T>(query: string, ...bindings: (string | number | null)[]) => {
        const stmt = db.prepare(query)
        let rows: T[] = []
        if (stmt.columns().length > 0) rows = stmt.all(...bindings) as T[]
        else stmt.run(...bindings)
        return { toArray: () => rows }
      },
    },
    setAlarm: (at: number) => void st.alarms.push(at),
    deleteAll: () => {
      st.cleared++
      db.exec('DROP TABLE IF EXISTS counters')
    },
  }
  return st
}

export const counterPorts = (start = Date.UTC(2026, 10, 30, 12)) => {
  const st = memoryCounter()
  let now = start
  return {
    st,
    now: () => now,
    advance: (ms: number) => {
      now += ms
    },
    take: (key: string, cap: number, ends: number) => takeCount(st, key, cap, ends, now),
    once: (key: string, ends: number) => seeOnce(st, key, ends, now),
    release: (key: string) => releaseCount(st, key, now),
  }
}
