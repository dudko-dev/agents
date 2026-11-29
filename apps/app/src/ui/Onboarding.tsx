import type { ReactNode } from 'react'
import { useI18n } from '../i18n/react.tsx'
import { PROVIDERS, PROVIDER_ORDER } from '../providers/registry.ts'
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
          <span>Agent</span>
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
        {PROVIDER_ORDER.map((id) => (
          <li key={id}>
            <button type="button" className="provider" onClick={() => onPick(id)}>
              <span className="provider__name">{PROVIDERS[id].label}</span>
              <span className="provider__blurb">{t(PROVIDERS[id].blurb)}</span>
              {connected.includes(id) && <span className="badge">{t('set.connected')}</span>}
            </button>
          </li>
        ))}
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
