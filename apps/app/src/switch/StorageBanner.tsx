import { Suspense, lazy, useState } from 'react'
import { useI18n } from '../i18n/react.tsx'
import { storageKey } from '../storage.ts'
import { askToLetGo } from '../storage.ts'
import { ranOut } from './env.ts'
import type { Why } from './start.ts'
import type { SwitchTexts } from './texts/index.ts'

const BackupDialog = lazy(() =>
  import('../ui/settings/BackupSection.tsx').then((m) => ({ default: m.BackupDialog })),
)

/** `noEstimate` will not change by itself: said until dismissed once, then only in Settings. */
const KEY = storageKey('storage-note')

const dismissedBefore = (): boolean => {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

const keep = () => {
  try {
    localStorage.setItem(KEY, '1')
  } catch {
    /* said again next time */
  }
}

/** Why the app is still on the old data, with "Back up" and "Try again". */
export const StorageBanner = ({
  why,
  texts,
  inSettings,
}: {
  why: Why
  texts: SwitchTexts
  inSettings: boolean
}) => {
  const { t } = useI18n()
  const forGood = why === 'noEstimate'
  const [gone, setGone] = useState(() => forGood && dismissedBefore())
  const [backingUp, setBackingUp] = useState(false)
  if (gone && !inSettings) return null
  return (
    <>
      <p className="offline update" role="status" data-testid="storage-note">
        <span>{texts[`banner.${why === 'ranOut' ? 'noRoom' : why}`]}</span>
        {/* One group: on a narrow screen they go under the sentence together. */}
        <span className="prow__actions">
          <button type="button" className="btn btn--small" onClick={() => setBackingUp(true)}>
            {t('bk.backUp')}
          </button>
          {!forGood && (
            // The next start tries again; other tabs on the old data let go of it for that.
            <button
              type="button"
              className="btn btn--small"
              onClick={() => {
                // The one way a move that ran out of room is tried again.
                ranOut.write(false)
                askToLetGo()
                window.location.reload()
              }}
            >
              {t('ks.semRetry')}
            </button>
          )}
          {!gone && (
            <button
              type="button"
              className="btn btn--small"
              onClick={() => {
                if (forGood) keep()
                setGone(true)
              }}
            >
              {t('common.dismiss')}
            </button>
          )}
        </span>
      </p>
      {backingUp && (
        <Suspense fallback={null}>
          <BackupDialog onClose={() => setBackingUp(false)} onSaved={() => {}} />
        </Suspense>
      )}
    </>
  )
}
