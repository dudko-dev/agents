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

/** The settings' install section: the button, the iOS hint, or "installed". */
export const InstallSection = ({ install }: { install: InstallState }) => {
  const { t } = useI18n()
  if (install.installed) return <p className="muted">{t('pwa.installed')}</p>
  if (install.canInstall) {
    return (
      <button type="button" className="btn" onClick={() => void install.install()}>
        <InstallIcon /> {t('pwa.install')}
      </button>
    )
  }
  if (install.iosHint) return <p className="muted">{t('pwa.iosHint')}</p>
  return null
}
