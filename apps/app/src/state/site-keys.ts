import { useEffect, useMemo, useState } from 'react'
import type { IEgressSiteHeaders } from '@dudko.dev/agent-web'
import type { SiteKeyRecord } from '../agent/site-keys.ts'
import { onOtherTabChange, siteKeyRef } from '../storage.ts'
import { readSettings, updateSettings } from './settings.ts'
import { readSecret, removeSecret, saveSecret, secretRefs } from './vault.ts'

/**
 * The values of the sites' headers: in the core's vault, where the model keys are (AES-GCM with a
 * non-extractable key, IndexedDB), one record per host. What is not secret of a site is in the
 * settings (`agent/site-keys.ts`). A value is read at the moment it is used - a request to the
 * site, a change of the form, a backup under a passphrase - and is in no React state.
 */
const listeners = new Set<() => void>()
const tell = (): void => {
  for (const listener of listeners) listener()
}

/** The values of a site, exactly the record's names; undefined where they are not all here. */
export const readSiteHeaders = async (
  record: SiteKeyRecord,
): Promise<Record<string, string> | undefined> => {
  const stored = await readSecret(siteKeyRef(record.host)).catch(() => undefined)
  if (!stored) return undefined
  try {
    const parsed = JSON.parse(stored) as Record<string, unknown>
    const values: Record<string, string> = {}
    for (const name of record.headers)
      if (typeof parsed[name] === 'string') values[name] = parsed[name]
    return Object.keys(values).length === record.headers.length &&
      Object.keys(parsed).length === record.headers.length
      ? values
      : undefined
  } catch {
    return undefined
  }
}

export const hasSiteHeaders = async (host: string): Promise<boolean> =>
  (await secretRefs()).includes(siteKeyRef(host))

export const setSiteHeaders = async (
  host: string,
  values: Record<string, string>,
): Promise<void> => {
  await saveSecret(siteKeyRef(host), JSON.stringify(values))
  tell()
}

export const deleteSiteHeaders = async (host: string): Promise<void> => {
  await removeSecret(siteKeyRef(host))
  tell()
}

/**
 * Keep a site the person set up: its values first, so that the settings never name a key that is
 * not there, then the record.
 */
export const saveSiteKey = async (
  record: SiteKeyRecord,
  values: Record<string, string>,
): Promise<void> => {
  await setSiteHeaders(record.host, values)
  updateSettings((settings) => {
    const now = settings.siteKeys ?? []
    return {
      siteKeys: now.some((k) => k.host === record.host)
        ? now.map((k) => (k.host === record.host ? record : k))
        : [...now, record],
    }
  })
}

/** Take a site's access away: the record first - from then on nothing is sent -, then the values. */
export const removeSiteKey = async (host: string): Promise<void> => {
  updateSettings((settings) => ({
    siteKeys: (settings.siteKeys ?? []).filter((k) => k.host !== host),
  }))
  await deleteSiteHeaders(host)
}

/**
 * A site's part of the core's `egress.siteHeaders`. The values are read for each request, as they
 * are THEN: a run that goes on sends nothing once the person deleted the site, switched reading
 * off or took the permission to change data back - whatever it was made with.
 */
export const siteHeadersOf = (built: SiteKeyRecord): IEgressSiteHeaders => ({
  host: built.host,
  write: built.write === true,
  headers: async () => {
    const settings = readSettings()
    const now = settings.egress ? settings.siteKeys?.find((k) => k.host === built.host) : undefined
    const values = now && (now.write || !built.write) ? await readSiteHeaders(now) : undefined
    // The core says only that the headers could not be read: nothing of this is shown.
    if (!values) throw new Error('not set up any more')
    return values
  },
})

/** A site as the screens show it: `missing`, its values are not on this device. */
export type SiteKeyState = SiteKeyRecord & { missing?: boolean }

/**
 * The person's sites, each marked when its values are not here (a backup restored without its
 * passphrase): kept up with this tab's changes and the other tabs'. A site not looked at yet is
 * not marked.
 */
export const useSiteKeys = (records: readonly SiteKeyRecord[] | undefined): SiteKeyState[] => {
  const [here, setHere] = useState<ReadonlyMap<string, boolean>>(() => new Map())
  useEffect(() => {
    if (!records?.length) return
    let live = true
    const read = (): void => {
      void secretRefs().then(
        (ids) => {
          if (live) setHere(new Map(records.map((r) => [r.host, ids.includes(siteKeyRef(r.host))])))
        },
        () => {},
      )
    }
    read()
    listeners.add(read)
    const offOthers = onOtherTabChange('credentials', read)
    return () => {
      live = false
      listeners.delete(read)
      offOthers()
    }
  }, [records])
  return useMemo(
    () => (records ?? []).map((r) => (here.get(r.host) === false ? { ...r, missing: true } : r)),
    [records, here],
  )
}
