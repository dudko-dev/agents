import { useState } from 'react'
import { useI18n } from '../i18n/react.tsx'
import { asProviderError, type ProviderError } from '../providers/errors.ts'
import { PROVIDERS, PROVIDER_ORDER } from '../providers/registry.ts'
import type { ProviderId } from '../providers/types.ts'
import type { useInstall } from '../pwa/use-install.ts'
import { InstallSection } from './Install.tsx'
import { ErrorText } from './KeyForm.tsx'
import { LanguageSelect } from './LanguageSelect.tsx'
import { BackIcon } from './Mark.tsx'

/** One provider's row: connected or not, whether it answers in the chat, and what can be done. */
const ProviderRow = ({
  id,
  connected,
  operator,
  onUse,
  onConnect,
  onModels,
  onRecheck,
  onRemove,
}: {
  id: ProviderId
  connected: boolean
  operator: boolean
  onUse: () => void
  onConnect: () => void
  onModels: () => void
  /** Read the provider's models again with its stored key: the picks everywhere follow. */
  onRecheck: () => Promise<void>
  onRemove: () => Promise<void>
}) => {
  const { t } = useI18n()
  const [state, setState] = useState<'idle' | 'checking' | 'ok'>('idle')
  const [error, setError] = useState<ProviderError | undefined>()
  const recheck = async () => {
    setState('checking')
    setError(undefined)
    try {
      await onRecheck()
      setState('ok')
    } catch (err) {
      setError(asProviderError(err))
      setState('idle')
    }
  }
  return (
    <li className="card prow" data-provider={id}>
      <div className="prow__head">
        <span className="prow__name">{PROVIDERS[id].label}</span>
        {connected ? (
          <span className={operator ? 'badge badge--accent' : 'badge'}>
            {operator ? t('set.operator') : t('set.connected')}
          </span>
        ) : null}
      </div>
      <p className="muted small">{t(PROVIDERS[id].blurb)}</p>
      {connected ? (
        <div className="prow__actions">
          {!operator && (
            <button type="button" className="btn btn--small" onClick={onUse}>
              {t('set.useForChat')}
            </button>
          )}
          <button type="button" className="btn btn--small" onClick={onModels}>
            {t('set.models')}
          </button>
          <button
            type="button"
            className="btn btn--small"
            onClick={() => void recheck()}
            disabled={state === 'checking'}
          >
            {state === 'checking' ? t('key.checking') : t('set.recheck')}
          </button>
          <button
            type="button"
            className="btn btn--small btn--danger"
            onClick={() => {
              if (window.confirm(t('set.removeConfirm', { provider: PROVIDERS[id].label })))
                void onRemove()
            }}
          >
            {t('set.remove')}
          </button>
        </div>
      ) : (
        <div className="prow__actions">
          <button type="button" className="btn btn--small" onClick={onConnect}>
            {t('set.connect')}
          </button>
        </div>
      )}
      {state === 'ok' && (
        <p className="ok" role="status">
          {t('set.keyOk')}
        </p>
      )}
      {error && <ErrorText error={error} />}
    </li>
  )
}

/** "Delete everything on this device", after a confirmation. */
const DeleteEverything = ({ onDelete }: { onDelete: () => Promise<void> }) => {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  return (
    <button
      type="button"
      className="btn btn--danger"
      disabled={busy}
      onClick={() => {
        if (!window.confirm(t('set.deleteAllConfirm'))) return
        setBusy(true)
        void onDelete().finally(() => setBusy(false))
      }}
    >
      {t('set.deleteAll')}
    </button>
  )
}

export const SettingsScreen = ({
  connected,
  operator,
  install,
  onBack,
  onUse,
  onConnect,
  onModels,
  onRecheck,
  onRemove,
  onDeleteEverything,
}: {
  connected: ProviderId[]
  operator: ProviderId | undefined
  install: ReturnType<typeof useInstall>
  onBack: () => void
  onUse: (id: ProviderId) => void
  onConnect: (id: ProviderId) => void
  onModels: (id: ProviderId) => void
  onRecheck: (id: ProviderId) => Promise<void>
  onRemove: (id: ProviderId) => Promise<void>
  onDeleteEverything: () => Promise<void>
}) => {
  const { t } = useI18n()
  return (
    <div className="settings">
      <div className="settings__head">
        <button
          type="button"
          className="iconbtn"
          onClick={onBack}
          aria-label={t('set.back')}
          title={t('set.back')}
        >
          <BackIcon />
        </button>
        <h1>{t('set.title')}</h1>
      </div>
      <section className="settings__section" aria-labelledby="set-language">
        <h2 id="set-language" className="section-title">
          <label htmlFor="settings-language">{t('set.language')}</label>
        </h2>
        <LanguageSelect id="settings-language" />
      </section>
      <section className="settings__section" aria-labelledby="set-providers">
        <h2 id="set-providers" className="section-title">
          {t('set.providers')}
        </h2>
        <ul className="prows" role="list">
          {PROVIDER_ORDER.map((id) => (
            <ProviderRow
              key={id}
              id={id}
              connected={connected.includes(id)}
              operator={operator === id}
              onUse={() => onUse(id)}
              onConnect={() => onConnect(id)}
              onModels={() => onModels(id)}
              onRecheck={() => onRecheck(id)}
              onRemove={() => onRemove(id)}
            />
          ))}
        </ul>
      </section>
      {(install.installed || install.canInstall || install.iosHint) && (
        <section className="settings__section" aria-labelledby="set-install">
          <h2 id="set-install" className="section-title">
            {t('pwa.install')}
          </h2>
          <InstallSection install={install} />
        </section>
      )}
      <section className="settings__section" aria-labelledby="set-data">
        <h2 id="set-data" className="section-title">
          {t('set.data')}
        </h2>
        <p className="muted">{t('set.dataText')}</p>
        <p className="muted small">{t('set.deleteAllText')}</p>
        <DeleteEverything onDelete={onDeleteEverything} />
      </section>
    </div>
  )
}
