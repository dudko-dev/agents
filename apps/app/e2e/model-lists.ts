/**
 * The providers' stored model lists, in the tests of the storage move (`e2e-switch/`, and the
 * extension's `apps/chrome/e2e/move.spec.ts`). A list a build stored under another
 * `LISTING_SCHEMA` is read from the provider again once the app opens on it, so what a move
 * leaves is compared after that read, and without when a list was read.
 */
import { expect } from '@playwright/test'
import { LISTING_SCHEMA } from '../src/models/tiers.ts'

/** What a spec's `records` reads of the new store: each of its stores as [key, value] pairs. */
type Records = Record<string, unknown>

export interface ModelList {
  provider: string
  listing: { schema?: number; fetchedAt?: number }
}

/** The new store's model records. */
export const modelLists = (records: Records): ModelList[] =>
  ((records['agent-app-store.kv'] ?? []) as [unknown, { ns: string; json: string }][])
    .filter(([, row]) => row.ns === 'models')
    .map(([, row]) => JSON.parse(row.json) as ModelList)

/**
 * The new store's rows to compare: without what says when a row was written, or when a provider's
 * model list was read.
 */
export const comparable = (records: Records) =>
  JSON.parse(
    JSON.stringify(records, function (this: { ns?: string }, name, value: unknown) {
      if (name === 'updated_at' || name === 'change_seq' || name === '_i_touched') return undefined
      if (name !== 'json' || this.ns !== 'models') return value
      const record = JSON.parse(value as string) as ModelList
      delete record.listing.fetchedAt
      return record
    }),
  ) as Records

/**
 * Until every stored list is of this build's schema, so that a page closed right after has left
 * the same rows every time. `read` reads the new store.
 */
export const listsRead = (read: () => Promise<Records>) =>
  expect
    .poll(async () => [...new Set(modelLists(await read()).map((r) => r.listing.schema))])
    .toEqual([LISTING_SCHEMA])
