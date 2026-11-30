// Exact counters with an end (security boundary: the daily turn budget, the e-mail caps, the
// single use of a Turnstile token, a duplicate e-mail). One Durable Object per key
// (`CounterDO`, durable.ts: idFromName(key)), so a count is one object's: calls to it run one at
// a time - no two requests see the same count, no lost update. A key past its end starts again
// from zero; the object's alarm deletes it then (nothing is kept for a visitor who came once).
// A counter that cannot be reached refuses (the caller's error: 503) - never an open door.
export type SqlValue = string | number | null

export interface ICounterSql {
  exec: <T = Record<string, SqlValue>>(
    query: string,
    ...bindings: SqlValue[]
  ) => { toArray: () => T[] }
}

export interface ICounterStorage {
  sql: ICounterSql
  setAlarm: (at: number) => Promise<void> | void
  deleteAll: () => Promise<void> | void
}

const ensure = (sql: ICounterSql): void => {
  sql.exec(
    'CREATE TABLE IF NOT EXISTS counters (key TEXT PRIMARY KEY, n INTEGER NOT NULL, ends INTEGER NOT NULL)',
  )
}

const current = (sql: ICounterSql, key: string, now: number): { n: number; ends: number } => {
  const row = sql
    .exec<{ n: number; ends: number }>('SELECT n, ends FROM counters WHERE key = ?', key)
    .toArray()[0]
  return row && row.ends > now ? row : { n: 0, ends: 0 }
}

export interface ITake {
  ok: boolean
  n: number
}

// One more under `cap` until `ends`; refused at the cap (the count does not move).
export const takeCount = async (
  st: ICounterStorage,
  key: string,
  cap: number,
  ends: number,
  now: number,
): Promise<ITake> => {
  ensure(st.sql)
  const c = current(st.sql, key, now)
  if (c.n >= cap) return { ok: false, n: c.n }
  const n = c.n + 1
  const end = c.ends > now ? c.ends : ends
  st.sql.exec(
    'INSERT INTO counters (key, n, ends) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET n = excluded.n, ends = excluded.ends',
    key,
    n,
    end,
  )
  await st.setAlarm(end)
  return { ok: true, n }
}

// True the first time `key` is seen before its end.
export const seeOnce = async (
  st: ICounterStorage,
  key: string,
  ends: number,
  now: number,
): Promise<boolean> => (await takeCount(st, key, 1, ends, now)).ok

// Gives back one taken under `key` (a take whose purpose then failed: an e-mail refused or not
// sent spends nothing). Never below zero; a key past its end is already gone.
export const releaseCount = async (
  st: ICounterStorage,
  key: string,
  now: number,
): Promise<void> => {
  ensure(st.sql)
  const c = current(st.sql, key, now)
  if (c.n <= 0) return
  st.sql.exec('UPDATE counters SET n = ? WHERE key = ?', c.n - 1, key)
}

// The alarm: a key past its end is gone (one key per object: the object is emptied).
export const expire = async (st: ICounterStorage, now: number): Promise<void> => {
  ensure(st.sql)
  st.sql.exec('DELETE FROM counters WHERE ends <= ?', now)
  const left = st.sql
    .exec<{ ends: number }>('SELECT MIN(ends) AS ends FROM counters')
    .toArray()[0]?.ends
  if (left) await st.setAlarm(left)
  else await st.deleteAll()
}
