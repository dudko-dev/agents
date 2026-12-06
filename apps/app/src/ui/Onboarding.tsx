import type { ReactNode } from 'react'
import { host } from '#app-host'
import { useI18n } from '../i18n/react.tsx'
import { PROVIDERS, newServerProvider, providerRows } from '../providers/registry.ts'
import type { ProviderId } from '../providers/types.ts'
import type { useInstall } from '../pwa/use-install.ts'
import { InstallButton } from './Install.tsx'
import { LanguageSelect } from './LanguageSelect.tsx'
import { Mark } from './Mark.tsx'

/** A page of the app outside the chat: the brand, the language, Install, and the content. */
export const Page = ({
  install,
  children,
  wide = false,
  head,
}: {
  install: ReturnType<typeof useInstall>
  children: ReactNode
  wide?: boolean
  /** The sticky header of a screen above the chat (`ScreenHead`): it takes the bar's place. */
  head?: ReactNode
}) =>
  head ? (
    <div className="page page--screen">
      {head}
      <main className={wide ? 'page__main page__main--wide' : 'page__main'}>{children}</main>
    </div>
  ) : (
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
        <span className="page__tools">
          <InstallButton install={install} />
          <LanguageSelect id="page-language" compact />
        </span>
      </header>
      <main className={wide ? 'page__main page__main--wide' : 'page__main'}>{children}</main>
    </div>
  )

/** The first screen: what this is, and the provider to connect. */
export const ProviderPicker = ({
  connected,
  onPick,
}: {
  connected: ProviderId[]
  onPick: (provider: ProviderId) => void
}) => {
  const { t } = useI18n()
  return (
    <section aria-labelledby="pick-title">
      <h2 id="pick-title" className="section-title">
        {t('onb.pick')}
      </h2>
      <ul className="providers" role="list">
        {providerRows(connected).map((row) => {
          // "Your server": a new one of the person's servers, with an id of its own.
          const id = row === 'add-server' ? undefined : row
          const def = id ? PROVIDERS[id] : PROVIDERS.local
          return (
            <li key={row}>
              <button
                type="button"
                className="provider"
                data-testid={row === 'add-server' ? 'add-server' : undefined}
                onClick={() => onPick(id ?? newServerProvider())}
              >
                <span className="provider__name">{def.label}</span>
                <span className="provider__blurb">{t(def.blurb)}</span>
                {id && connected.includes(id) && (
                  <span className="badge">{t('set.connected')}</span>
                )}
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

export const OnboardingIntro = () => {
  const { t } = useI18n()
  return (
    <div className="intro">
      <h1>{t('onb.title')}</h1>
      <p className="lead">{t('onb.lead')}</p>
    </div>
  )
}

/** The site's terms of use (outside the app's scope: a tab of its own, the app stays). */
export const TERMS_URL = '/terms/'
/** The site's page of every way to support the project (outside the app's scope: a tab of its own). */
export const SUPPORT_URL = '/support/'

/**
 * What the app is, in one line, and the two links: the terms of use and support. On the start
 * screen (before a key is connected) and in Settings → App and data.
 */
export const LegalLinks = () => {
  const { t } = useI18n()
  return (
    <p className="legal muted small" data-testid="legal">
      <span>{t('legal.note')}</span>{' '}
      <a href={TERMS_URL} target="_blank" rel="noopener">
        {t('legal.terms')}
      </a>{' '}
      <a href={SUPPORT_URL} target="_blank" rel="noopener">
        {t('legal.support')}
      </a>
    </p>
  )
}
