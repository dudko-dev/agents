import { host as appHost } from '#app-host'
import { useId, useState, type FormEvent } from 'react'
import {
  SITE_HEADERS_MAX,
  SITE_KEYS_MAX,
  isAuthorization,
  keyHostOf,
  siteKeyOf,
  type SiteKeyProblem,
  type SiteKeyRecord,
} from '../../agent/site-keys.ts'
import type { MessageKey } from '../../i18n/en.ts'
import { useI18n } from '../../i18n/react.tsx'
import { readSiteHeaders, saveSiteKey } from '../../state/site-keys.ts'
import { RevealButton } from '../KeyForm.tsx'
import { Switch } from './Switch.tsx'

/** Why the form was not saved, in its words. */
const SAID: Record<SiteKeyProblem['why'] | 'save', MessageKey> = {
  host: 'set.keyBadHost',
  taken: 'set.keyHasOne',
  full: 'set.keyTooMany',
  token: 'set.keyNoToken',
  noName: 'set.keyNoName',
  badName: 'set.keyBadName',
  refused: 'set.keyRefusedName',
  twice: 'set.keyTwice',
  noValue: 'set.keyNoValue',
  badValue: 'set.keyBadValue',
  many: 'set.keyManyHeaders',
  save: 'set.keyNotSaved',
}

/**
 * A header row of the form. Its id is its own: a row's fields, and whether its value is shown, go
 * with the row - not with the place it is at, which another row takes when one is removed.
 */
interface Row {
  id: number
  name: string
  value: string
}
let rowCount = 0
const newRow = (name = ''): Row => ({ id: ++rowCount, name, value: '' })
/** The row the custom way shows before anything is typed. */
const FIRST_ROW: Row = { id: 0, name: '', value: '' }

/** A field that holds a secret: hidden until "Show", and never filled with what is stored. */
const Secret = ({
  id,
  value,
  saved,
  invalid,
  onChange,
}: {
  id: string
  value: string
  /** A value is stored for it: said in the empty field. */
  saved: boolean
  invalid?: boolean
  onChange: (value: string) => void
}) => {
  const { t } = useI18n()
  const [shown, setShown] = useState(false)
  // Emptied, it hides again: what is typed next starts unseen.
  if (shown && value === '') setShown(false)
  return (
    <div className="field__row">
      <input
        id={id}
        className="input"
        type={shown ? 'text' : 'password'}
        dir="ltr"
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        placeholder={saved ? t('set.keySaved') : undefined}
        aria-invalid={invalid ? true : undefined}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {value !== '' && <RevealButton shown={shown} onToggle={() => setShown((s) => !s)} />}
    </div>
  )
}

/**
 * The form of one site's access (Settings → Tools): a Bearer token, or headers of the person's
 * own, and whether the assistant may change data there. A stored value is never shown: an empty
 * field keeps it. What is typed goes from the form into the vault and nowhere else.
 */
export const SiteKeyForm = ({
  host,
  record,
  missing,
  records,
  listed,
  onDone,
  onDelete,
}: {
  /** The site of the list the key is for; absent: a new site, whose address is typed. */
  host?: string | undefined
  /** The site's key as it is, being changed; absent: none yet. */
  record?: SiteKeyRecord | undefined
  /** Its values are not on this device: every one has to be typed. */
  missing?: boolean | undefined
  records: readonly SiteKeyRecord[]
  /** There is a list of allowed sites, which a new site appears in. */
  listed: boolean
  onDone: () => void
  onDelete?: (() => void) | undefined
}) => {
  const { t } = useI18n()
  const id = useId()
  const fixed = record?.host ?? host
  const [address, setAddress] = useState('')
  const [bearer, setBearer] = useState(record ? record.bearer === true : true)
  const [token, setToken] = useState('')
  const [headers, setHeaders] = useState(() =>
    (record?.headers ?? [])
      .filter((name) => !(record?.bearer && isAuthorization(name)))
      .map((name) => newRow(name)),
  )
  const [write, setWrite] = useState(record?.write === true)
  const [problem, setProblem] = useState<SiteKeyProblem | { why: 'save' }>()
  const [busy, setBusy] = useState(false)
  // The custom way always shows a row to type in.
  const rows = !bearer && headers.length === 0 ? [FIRST_ROW] : headers
  const target = fixed ?? keyHostOf(address)
  const saved = (name: string): boolean =>
    !missing && !!record?.headers.some((n) => n.toLowerCase() === name.trim().toLowerCase())
  const savedToken = !missing && record?.bearer === true

  const change = (at: number, patch: Partial<{ name: string; value: string }>) => {
    setProblem(undefined)
    setHeaders(rows.map((row, i) => (i === at ? { ...row, ...patch } : row)))
  }
  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    try {
      const stored = record ? await readSiteHeaders(record) : undefined
      const made = siteKeyOf(
        { host: fixed ?? address, bearer, token, headers: rows, write },
        records,
        record,
        stored,
      )
      if ('why' in made) return setProblem(made)
      // A key added to a site of the list is that site's, whatever the list writes it like.
      await saveSiteKey(made.record, made.values)
      onDone()
    } catch {
      setProblem({ why: 'save' })
    } finally {
      setBusy(false)
    }
  }

  const bad = (...why: string[]) => !!problem && why.includes(problem.why)
  // Said once, under the first value the form asks for.
  const unseen = (
    <p className="hint">
      {target ? t('set.keyPrivate', { host: target }) : t('set.keyPrivateSite')}{' '}
      {t(appHost.siteAccess ? 'set.keyCorsAccess' : 'set.keyCors')}
    </p>
  )

  return (
    <form
      className="sitekey"
      onSubmit={(e) => void save(e)}
      noValidate
      aria-label={fixed ? `${t('set.keyAdd')} ${fixed}` : t('set.keyAddSite')}
      data-testid="site-key-form"
    >
      {!fixed && (
        <div className="field">
          <label htmlFor={`${id}-host`}>{t('set.hosts')}</label>
          <input
            id={`${id}-host`}
            className="input"
            type="text"
            inputMode="url"
            dir="ltr"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            aria-invalid={bad('host', 'taken') ? true : undefined}
            value={address}
            onChange={(e) => {
              setProblem(undefined)
              setAddress(e.target.value)
            }}
          />
          {listed && <p className="hint">{t('set.keyListed')}</p>}
        </div>
      )}
      <fieldset className="choice">
        <legend>{t('set.keyHow')}</legend>
        <div className="choice__options">
          <label className="choice__option">
            <input
              type="radio"
              name={id}
              checked={bearer}
              onChange={() => {
                setProblem(undefined)
                setBearer(true)
              }}
            />
            <span>{t('set.keyBearer')}</span>
          </label>
          <label className="choice__option">
            <input
              type="radio"
              name={id}
              checked={!bearer}
              onChange={() => {
                setProblem(undefined)
                setBearer(false)
              }}
            />
            <span>{t('set.keyCustom')}</span>
          </label>
        </div>
      </fieldset>
      {bearer && (
        <div className="field">
          <label htmlFor={`${id}-token`}>{t('set.keyToken')}</label>
          <Secret
            id={`${id}-token`}
            value={token}
            saved={savedToken}
            invalid={bad('token')}
            onChange={(value) => {
              setProblem(undefined)
              setToken(value)
            }}
          />
          {savedToken && <p className="hint">{t('set.keyReplace')}</p>}
        </div>
      )}
      {bearer && unseen}
      {rows.map((row, at) => (
        <div className="sitekey__header" key={row.id} data-testid="site-key-header">
          <div className="field">
            <label htmlFor={`${id}-name-${at}`}>{t('mcp.headerName')}</label>
            <input
              id={`${id}-name-${at}`}
              className="input"
              type="text"
              dir="ltr"
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              value={row.name}
              onChange={(e) => change(at, { name: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor={`${id}-value-${at}`}>{t('mcp.headerValue')}</label>
            <Secret
              id={`${id}-value-${at}`}
              value={row.value}
              saved={saved(row.name)}
              onChange={(value) => change(at, { value })}
            />
            {saved(row.name) && <p className="hint">{t('set.keyReplace')}</p>}
          </div>
          {!bearer && at === 0 && unseen}
          {(bearer || at > 0) && (
            <button
              type="button"
              className="btn btn--small"
              onClick={() => {
                setProblem(undefined)
                setHeaders(rows.filter((_, i) => i !== at))
              }}
            >
              {t('set.keyRemoveHeader')}
            </button>
          )}
        </div>
      ))}
      {rows.length + (bearer ? 1 : 0) < SITE_HEADERS_MAX && (
        <button
          type="button"
          className="btn btn--small sitekey__more"
          onClick={() => setHeaders([...rows, newRow()])}
        >
          {t('set.keyMoreHeader')}
        </button>
      )}
      <div className="sitekey__write">
        <div className="across__row">
          <span className="across__name">{t('set.keyWrite')}</span>
          <Switch
            checked={write}
            label={t('set.keyWrite')}
            describedBy={`${id}-write`}
            onChange={setWrite}
          />
        </div>
        <p id={`${id}-write`} className="hint">
          {t('set.keyWriteNote')}
        </p>
      </div>
      {problem && (
        <p className="error" role="alert">
          {t(SAID[problem.why], {
            host: 'host' in problem ? problem.host : '',
            name: 'name' in problem ? problem.name : '',
            max: problem.why === 'full' ? SITE_KEYS_MAX : SITE_HEADERS_MAX,
          })}
        </p>
      )}
      <div className="sitekey__actions">
        <button type="submit" className="btn btn--primary" disabled={busy}>
          {t('mem.save')}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={onDone}>
          {t('common.cancel')}
        </button>
        {onDelete && (
          <button
            type="button"
            className="btn btn--danger sitekey__delete"
            disabled={busy}
            onClick={onDelete}
          >
            {t('set.keyDeleteSite')}
          </button>
        )}
      </div>
    </form>
  )
}
