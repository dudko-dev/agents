import { useEffect, useState } from 'react'
import { host } from '#app-host'
import { labels as english } from '@dudko.dev/agent-web-ui/locales/en'
import { useI18n } from '../i18n/react.tsx'
import { reloadForUpdate } from '../pwa/reload.ts'
import { useUpdate } from '../pwa/use-update.ts'
import { noteReload, reloadedForIt } from '../state/outdated.ts'
import { Mark } from './Mark.tsx'

/**
 * Shown instead of the whole app where the data is newer than the page (`state/outdated.ts`):
 * that the data is there, and "Reload". No first run, no restore, nothing to write with.
 */
export const OutdatedPage = () => {
  const { t, labels } = useI18n()
  // This page has nothing to lose: a newer version that arrives while it is open is taken.
  useUpdate(false)
  // Came back just as old after "Reload": what else to do, rather than round and round.
  const [still] = useState(reloadedForIt)
  const [busy, setBusy] = useState(false)
  // Filled after the first paint: a live region that comes with its words is not read out.
  const [said, setSaid] = useState('')
  useEffect(() => {
    if (!still) return
    const after = setTimeout(() => setSaid(t('outdated.still')), 100)
    return () => clearTimeout(after)
  }, [still, t])
  return (
    <div className="page">
      <header className="page__bar">
        <span className="brand">
          <Mark size={22} />
          {host.features.brand && (
            <span>
              Agent <b>App</b>
            </span>
          )}
        </span>
      </header>
      <main className="page__main">
        <div className="empty" data-testid="outdated">
          <span className="empty__mark">
            <Mark size={36} />
          </span>
          <h1>{labels.chatSaveReasons?.outdated ?? english.chatSaveReasons?.outdated}</h1>
          <p>{t('outdated.data')}</p>
          <p role="status">{said}</p>
          <button
            type="button"
            className="btn btn--primary"
            // Not `disabled`: the button keeps the focus while the new version is fetched.
            aria-disabled={busy}
            aria-busy={busy}
            onClick={() => {
              if (busy) return
              setBusy(true)
              noteReload(true)
              void reloadForUpdate()
            }}
          >
            {labels.chatPageReload ?? english.chatPageReload}
          </button>
        </div>
      </main>
    </div>
  )
}
