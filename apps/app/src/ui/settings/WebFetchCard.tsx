import { useEffect, useId, useState } from 'react'
import { EGRESS_ALLOW_MAX, egressHosts, isEgressAllow } from '../../agent/egress.ts'
import { useI18n } from '../../i18n/react.tsx'
import { Switch } from './Switch.tsx'

/**
 * App and data → Tools: reading the web (`agent/egress.ts`) - the switch and, with it on, the
 * hosts. Each change is kept at once, but a text that looks like a key is said and not kept.
 */
export const WebFetchCard = ({
  on,
  hosts,
  onChange,
}: {
  on: boolean
  hosts: string
  onChange: (patch: { egress?: boolean; egressAllow?: string }) => void
}) => {
  const { t } = useI18n()
  const id = useId()
  const [text, setText] = useState(hosts)
  // A change made elsewhere (another tab, a restored backup) is shown as it is stored.
  useEffect(() => setText(hosts), [hosts])
  const count = egressHosts(hosts).length
  const refused = !isEgressAllow(text)
  return (
    <section className="card tier" data-testid="webfetch-setting">
      <div className="across__row">
        <h3 className="across__name tier__name">{t('set.webFetch')}</h3>
        <Switch
          checked={on}
          label={t('set.webFetch')}
          onChange={(egress) => onChange({ egress })}
        />
      </div>
      <p className="tier__reason">{t('set.webFetchLead')}</p>
      {on && (
        <div className="field">
          <label className="field__label" htmlFor={id}>
            {t('set.hosts')}
          </label>
          <input
            id={id}
            className="input"
            type="text"
            dir="ltr"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            maxLength={EGRESS_ALLOW_MAX}
            placeholder="en.wikipedia.org, *.github.com"
            value={text}
            aria-invalid={refused ? true : undefined}
            aria-describedby={`${id}-note`}
            onChange={(e) => {
              setText(e.target.value)
              if (isEgressAllow(e.target.value)) onChange({ egressAllow: e.target.value })
            }}
          />
          {refused && (
            <p className="error" role="alert">
              {t('set.hostsSecret')}
            </p>
          )}
          <p id={`${id}-note`} className="hint">
            {t('set.hostsNote', { wildcard: '*.host' })}
          </p>
          <p className="muted small" data-testid="webfetch-state">
            {count ? t('set.webFetchHosts', { count }) : t('set.webFetchAny')}
          </p>
        </div>
      )}
    </section>
  )
}
