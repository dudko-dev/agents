import { Fragment, useId, useState, type FormEvent, type RefObject } from 'react'
import {
  addSite,
  DEFAULT_EGRESS_ALLOW,
  egressHosts,
  removeSite,
  type SiteRefusal,
} from '../../agent/egress.ts'
import type { MessageKey } from '../../i18n/en.ts'
import { useI18n } from '../../i18n/react.tsx'
import { Switch } from './Switch.tsx'

/** Why a change to the list was not made, in the card's words. */
const SAID: Record<SiteRefusal | 'last', MessageKey> = {
  secret: 'set.hostsSecret',
  bad: 'set.hostBad',
  duplicate: 'set.hostDuplicate',
  full: 'set.hostsFull',
  last: 'set.hostLast',
}

/** A host's name with a place to break after each dot, so that a name is never cut inside a part. */
const breakable = (host: string) =>
  host.split('.').map((part, i) => (
    <Fragment key={i}>
      {i > 0 && (
        <>
          .<wbr />
        </>
      )}
      {part}
    </Fragment>
  ))

/**
 * Settings → Tools: reading sites (`agent/egress.ts`) - the switch, the choice between the listed
 * sites and any, and the list. What is kept is one text of hosts, and an empty one means ANY
 * site: only "Any" writes it. So the last site is not removed, and the list "Any" replaced is
 * kept in `before` for the person's way back in the same visit of Settings. Under the list: a site
 * off it is asked about in the chat; one "Always" there added is marked.
 */
export const ReadingSitesCard = ({
  on,
  hosts,
  fromChat,
  before,
  onChange,
}: {
  on: boolean
  hosts: string
  /** The hosts "Always" in a chat added. */
  fromChat?: readonly string[] | undefined
  /** The list "Any" replaced; empty: the app's own list comes back. */
  before: RefObject<string>
  onChange: (patch: { egress?: boolean; egressAllow?: string }) => void
}) => {
  const { t } = useI18n()
  const id = useId()
  const [typed, setTyped] = useState('')
  const [said, setSaid] = useState<{ why: keyof typeof SAID; host: string }>()
  const sites = egressHosts(hosts)
  const any = sites.length === 0

  const choose = (toAny: boolean) => {
    if (toAny === any) return
    setSaid(undefined)
    if (toAny) before.current = hosts
    onChange({ egressAllow: toAny ? '' : before.current || DEFAULT_EGRESS_ALLOW })
  }
  const add = (event: FormEvent) => {
    event.preventDefault()
    if (!typed.trim()) return
    const next = addSite(hosts, typed)
    if ('refused' in next) return setSaid({ why: next.refused, host: typed.trim() })
    setSaid(undefined)
    setTyped('')
    onChange({ egressAllow: next.hosts })
  }
  const remove = (at: number) => {
    const next = removeSite(hosts, at)
    if (next === undefined) return setSaid({ why: 'last', host: sites[at]! })
    setSaid(undefined)
    onChange({ egressAllow: next })
  }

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
        <>
          <div className="choice__options" role="radiogroup" aria-label={t('set.webFetch')}>
            <label className="choice__option">
              <input type="radio" name={id} checked={!any} onChange={() => choose(false)} />
              <span>{t('set.onlyAllowed')}</span>
            </label>
            <label className="choice__option">
              <input type="radio" name={id} checked={any} onChange={() => choose(true)} />
              <span>{t('set.anySite')}</span>
            </label>
          </div>
          {any ? (
            <p className="note" data-testid="any-site-warning">
              {t('set.anySiteWarn')}
            </p>
          ) : (
            <>
              <ul className="sites" role="list">
                {sites.map((site, at) => (
                  <li key={`${at} ${site}`} className="sites__row">
                    <span className="sites__name">
                      <span className="sites__host" dir="ltr">
                        {breakable(site)}
                      </span>
                      {fromChat?.includes(site.toLowerCase()) && (
                        <span className="sites__from">{t('set.siteFromChat')}</span>
                      )}
                    </span>
                    <button
                      type="button"
                      className="btn btn--small"
                      aria-label={`${t('mcp.remove')} ${site}`}
                      onClick={() => remove(at)}
                    >
                      {t('mcp.remove')}
                    </button>
                  </li>
                ))}
              </ul>
              <form className="field" onSubmit={add} noValidate>
                <div className="field__row">
                  <input
                    className="input sites__input"
                    type="text"
                    inputMode="url"
                    dir="ltr"
                    autoComplete="off"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    aria-label={t('set.hosts')}
                    placeholder={t('set.hosts')}
                    aria-invalid={said && said.why !== 'last' ? true : undefined}
                    aria-describedby={`${id}-note`}
                    value={typed}
                    onChange={(e) => {
                      setTyped(e.target.value)
                      setSaid(undefined)
                    }}
                  />
                  <button type="submit" className="btn">
                    {t('mem.add')}
                  </button>
                </div>
                {said && (
                  <p className="error" role="alert">
                    {t(SAID[said.why], { host: said.host })}
                  </p>
                )}
                <p className="hint">{t('set.hostsAsk')}</p>
                <p id={`${id}-note`} className="hint">
                  {t('set.hostsNote', { wildcard: '*.host' })}
                </p>
              </form>
            </>
          )}
        </>
      )}
    </section>
  )
}
