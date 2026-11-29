import { useI18n } from '../i18n/react.tsx'
import { InstallIcon } from './Mark.tsx'
import type { useInstall } from '../pwa/use-install.ts'

type InstallState = ReturnType<typeof useInstall>

/** The header's Install button: shown only while the browser offers to install the app. */
export const InstallButton = ({ install }: { install: InstallState }) => {
  const { t } = useI18n()
  if (!install.canInstall) return null
  return (
    <button
      type="button"
      className="btn btn--ghost btn--small"
      onClick={() => void install.install()}
      title={t('pwa.install')}
    >
      <InstallIcon /> <span>{t('pwa.installShort')}</span>
    </button>
  )
}

/**
 * The settings' install section: the button, the iOS hint, or "installed". On an iPhone or iPad
 * it also says that each copy of the app on the Home Screen keeps its own data - a copy added
 * again starts empty, and removing one deletes what it holds (`bk.ios`): back up first.
 */
export const InstallSection = ({ install }: { install: InstallState }) => {
  const { t } = useI18n()
  const iosNote = install.ios ? (
    <p className="note" data-testid="ios-copies">
      {t('bk.ios')}
    </p>
  ) : null
  if (install.installed)
    return (
      <>
        <p className="muted">{t('pwa.installed')}</p>
        {iosNote}
      </>
    )
  if (install.canInstall) {
    return (
      <button type="button" className="btn" onClick={() => void install.install()}>
        <InstallIcon /> {t('pwa.install')}
      </button>
    )
  }
  if (install.iosHint)
    return (
      <>
        <p className="muted">{t('pwa.iosHint')}</p>
        {iosNote}
      </>
    )
  return null
}
