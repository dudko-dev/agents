import { host as appHost } from '#app-host'
import { Fragment, useId, useState, type FormEvent, type RefObject } from 'react'
import {
  addSite,
  DEFAULT_EGRESS_ALLOW,
  egressHosts,
  removeSite,
  same,
  type SiteRefusal,
} from '../../agent/egress.ts'
import { canHaveKey, type SiteKeyRecord } from '../../agent/site-keys.ts'
import type { MessageKey } from '../../i18n/en.ts'
import { useI18n } from '../../i18n/react.tsx'
import { removeSiteKey, useSiteKeys, type SiteKeyState } from '../../state/site-keys.ts'
import { Dialog } from '../Dialog.tsx'
import { SiteKeyForm } from './SiteKeyForm.tsx'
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
 *
 * A site of the list can have a key (`SiteKeyForm`): headers sent to that one host. A site with a
 * key is read without being listed, so it has its row here whether the list names it or not -
 * under "Any" in a block of its own. Deleting one asks first: the key goes too. The key of the
 * only listed site goes alone, the site staying, as an empty list would read any site.
 */
export const ReadingSitesCard = ({
  on,
  hosts,
  fromChat,
  keys,
  before,
  onChange,
}: {
  on: boolean
  hosts: string
  /** The hosts "Always" in a chat added. */
  fromChat?: readonly string[] | undefined
  /** The sites with a key (`settings.siteKeys`): names and permissions, never a value. */
  keys?: readonly SiteKeyRecord[] | undefined
  /** The list "Any" replaced; empty: the app's own list comes back. */
  before: RefObject<string>
  onChange: (patch: { egress?: boolean; egressAllow?: string }) => void
}) => {
  const { t } = useI18n()
  const id = useId()
  const [typed, setTyped] = useState('')
  const [said, setSaid] = useState<{ why: keyof typeof SAID; host: string }>()
  // The key form open: a site's (by its host), or a new site's.
  const [open, setOpen] = useState<{ host?: string }>()
  const [asking, setAsking] = useState<string>()
  const keyed = useSiteKeys(keys)
  const sites = egressHosts(hosts)
  const any = sites.length === 0
  const listed = (host: string) => sites.some((site) => same(site) === host)
  const onlyListed = asking !== undefined && sites.length === 1 && listed(asking)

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
  const forget = (host: string) => {
    setAsking(undefined)
    setOpen(undefined)
    setSaid(undefined)
    // The key first: from here on nothing is sent.
    void removeSiteKey(host)
    const at = sites.findIndex((site) => same(site) === host)
    const next = at < 0 ? undefined : removeSite(hosts, at)
    if (next !== undefined) onChange({ egressAllow: next })
    // "Any" keeps the list it replaced for the way back: the deleted site leaves that too.
    if (any && before.current)
      before.current = egressHosts(before.current)
        .filter((site) => same(site) !== host)
        .join(', ')
  }

  const row = (site: string, at: number | undefined, key: SiteKeyState | undefined) => {
    const host = same(site)
    return (
      <li key={`${at ?? 'key'} ${site}`} className="sites__row" data-site={host}>
        <span className="sites__name">
          <span className="sites__host" dir="ltr">
            {breakable(site)}
          </span>
          {fromChat?.includes(site.toLowerCase()) && (
            <span className="sites__from">{t('set.siteFromChat')}</span>
          )}
          {key &&
            (key.missing ? (
              <span className="sites__from sites__missing">{t('set.keyMissing')}</span>
            ) : (
              <span className="sites__from">
                {t('set.keyHeaders', { names: key.headers.join(', ') })}
              </span>
            ))}
          {key?.write && <span className="sites__from">{t('set.keyWrites')}</span>}
        </span>
        <span className="sites__actions">
          {key ? (
            <button
              type="button"
              className="btn btn--small"
              aria-label={`${t('mem.edit')} ${site}`}
              aria-expanded={open?.host === host}
              onClick={() => setOpen({ host })}
            >
              {t('mem.edit')}
            </button>
          ) : (
            canHaveKey(host) && (
              <button
                type="button"
                className="sites__keylink"
                aria-label={`${t('set.keyAdd')} ${site}`}
                aria-expanded={open?.host === host}
                onClick={() => setOpen({ host })}
              >
                {t('set.keyAdd')}
              </button>
            )
          )}
          <button
            type="button"
            className="btn btn--small"
            aria-label={`${t('mcp.remove')} ${site}`}
            onClick={() => (key ? setAsking(key.host) : remove(at!))}
          >
            {t('mcp.remove')}
          </button>
        </span>
        {open?.host === host && (
          <SiteKeyForm
            host={host}
            record={key}
            missing={key?.missing}
            records={keyed}
            listed={!any}
            onDone={() => setOpen(undefined)}
            onDelete={key ? () => setAsking(key.host) : undefined}
          />
        )}
      </li>
    )
  }
  const addKeyed = (
    <button
      type="button"
      className="sites__keylink sites__keyadd"
      aria-expanded={!!open && !open.host}
      onClick={() => setOpen({})}
    >
      {t('set.keyAddSite')}
    </button>
  )
  const newForm = open && !open.host && (
    <div className="sites__new">
      <SiteKeyForm records={keyed} listed={!any} onDone={() => setOpen(undefined)} />
    </div>
  )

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
            <>
              <p className="note" data-testid="any-site-warning">
                {t('set.anySiteWarn')}
              </p>
              {keyed.length > 0 && (
                <>
                  <h4 className="sites__title">{t('set.keySites')}</h4>
                  <ul className="sites" role="list">
                    {keyed.map((key) => row(key.host, undefined, key))}
                  </ul>
                </>
              )}
              <div>{addKeyed}</div>
              {newForm}
            </>
          ) : (
            <>
              <ul className="sites" role="list">
                {sites.map((site, at) =>
                  row(
                    site,
                    at,
                    keyed.find((k) => k.host === same(site)),
                  ),
                )}
                {keyed.filter((k) => !listed(k.host)).map((k) => row(k.host, undefined, k))}
              </ul>
              <form className="field" onSubmit={add} noValidate>
                <div className="sites__addrow">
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
                  <p id={`${id}-note`} className="hint sites__note">
                    {t(appHost.siteAccess ? 'set.hostsNoteAccess' : 'set.hostsNote', {
                      wildcard: '*.host',
                    })}
                  </p>
                  {addKeyed}
                </div>
                {said && (
                  <p className="error" role="alert">
                    {t(SAID[said.why], { host: said.host })}
                  </p>
                )}
                <p className="hint">{t('set.hostsAsk')}</p>
              </form>
              {newForm}
            </>
          )}
        </>
      )}
      {asking && (
        <Dialog
          title={t(onlyListed ? 'set.keyDelete' : 'set.keyDeleteSite')}
          onClose={() => setAsking(undefined)}
          testId="site-delete-dialog"
        >
          <p>{t(onlyListed ? 'set.keyDeleteLast' : 'set.keyDeleteAsk', { host: asking })}</p>
          <div className="prow__actions dialog__actions">
            <button type="button" className="btn btn--danger" onClick={() => forget(asking)}>
              {t(onlyListed ? 'set.keyDelete' : 'set.keyDeleteSite')}
            </button>
            <button type="button" className="btn" onClick={() => setAsking(undefined)}>
              {t('common.cancel')}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  )
}
