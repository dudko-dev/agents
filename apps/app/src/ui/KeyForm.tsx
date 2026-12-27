import { Fragment, useEffect, useId, useState, type FormEvent } from 'react'
import { useI18n } from '../i18n/react.tsx'
import { asProviderError, type ProviderError } from '../providers/errors.ts'
import { toUserError } from '../providers/user-error.ts'
import { PROVIDERS, listModels } from '../providers/registry.ts'
import {
  serverIdOf,
  type Credential,
  type Listing,
  type ProviderId,
  type ServerProviderId,
} from '../providers/types.ts'
import { HEADER_LIMITS, mergeServerEdit, serverFormOf } from '../providers/local.ts'
import { MAX_SERVER_NAME, cleanServerName, serverEntries } from '../providers/servers.ts'
import { getCredential } from '../state/vault.ts'
import { addressName } from '../state/servers-migrate.ts'

/** The error of a provider, in words. */
export const ErrorText = ({ error }: { error: ProviderError }) => {
  const { t } = useI18n()
  const { key, params } = toUserError(error)
  return (
    <p className="error" role="alert">
      {t(key, params)}
    </p>
  )
}

/** The eye of a secret field: show what was typed, or hide it again. */
export const RevealButton = ({ shown, onToggle }: { shown: boolean; onToggle: () => void }) => {
  const { t } = useI18n()
  return (
    <button
      type="button"
      className="field__reveal"
      aria-label={shown ? t('key.hide') : t('key.show')}
      title={shown ? t('key.hide') : t('key.show')}
      aria-pressed={shown}
      onClick={onToggle}
    >
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
        <path
          d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        <circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" strokeWidth="1.8" />
        {shown && (
          <path d="M4 4l16 16" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        )}
      </svg>
    </button>
  )
}

/**
 * A provider's credential form (its title is the screen's header): its fields (secrets hidden until "Show"), where to get a key, and
 * Connect - which checks the key with the provider before anything is stored.
 */
export const KeyForm = ({
  provider,
  server,
  onConnect,
}: {
  provider: ProviderId
  /**
   * One of the person's servers (`local:<id>`): its name, and - when it is edited - what its form
   * held, the secrets left out (`serverFormOf`): a secret left empty keeps the stored one, ONLY
   * while the address stays the same (`mergeServerEdit`).
   */
  server?: ServerForm
  onConnect: (credential: Credential, name?: string) => Promise<void>
}) => {
  const { t } = useI18n()
  const def = PROVIDERS[provider]
  const base = useId()
  const editing = Boolean(server?.editing)
  const [values, setValues] = useState<Credential>(() =>
    Object.fromEntries(
      def.fields.map((f) => [f.name, server?.values[f.name] ?? f.defaultValue ?? '']),
    ),
  )
  const [name, setName] = useState(server?.name ?? '')
  const [headerRows, setHeaderRows] = useState<{ name: string; value: string }[]>(() =>
    (server?.headerNames ?? []).map((n) => ({ name: n, value: '' })),
  )
  const nameClean = cleanServerName(name)
  const nameTaken = Boolean(
    server && server.taken.some((n) => n.toLowerCase() === nameClean.toLowerCase()),
  )
  const [shown, setShown] = useState<Record<string, boolean>>({})
  const [missing, setMissing] = useState<string[]>([])
  const [checking, setChecking] = useState(false)
  const [testing, setTesting] = useState(false)
  const [tested, setTested] = useState<
    { url: string; names: string[]; images: string[] } | undefined
  >()
  const [error, setError] = useState<ProviderError | undefined>()

  /** The filled fields, or undefined (and the empty required ones marked) when one is missing. */
  const filled = (): Credential | undefined => {
    const trimmed = Object.fromEntries(
      Object.entries(values)
        .filter(([k]) => !def.fields.find((f) => f.name === k)?.headers)
        .map(([k, v]) => [k, v.trim()])
        .filter(([, v]) => v),
    ) as Credential
    // The extra headers: the rows with a name, as one JSON object (an empty value of a header
    // being edited keeps the stored one - `mergeServerEdit`).
    const rows = headerRows.filter((r) => r.name.trim())
    if (rows.length)
      trimmed.headers = JSON.stringify(
        Object.fromEntries(rows.map((r) => [r.name.trim(), r.value.trim()])),
      )
    const empty = def.fields.filter((f) => f.required && !trimmed[f.name]).map((f) => f.name)
    setMissing(empty)
    return empty.length || nameTaken ? undefined : trimmed
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const credential = filled()
    if (!credential) return
    setChecking(true)
    setError(undefined)
    setTested(undefined)
    try {
      await onConnect(credential, server ? nameClean : undefined)
    } catch (err) {
      setError(asProviderError(err))
    } finally {
      setChecking(false)
    }
  }

  // "Test connection": the listing, read and shown - nothing is stored.
  const test = async () => {
    const credential = filled()
    if (!credential) return
    setTesting(true)
    setError(undefined)
    setTested(undefined)
    try {
      // Editing: the secrets left empty are the stored ones - the screen's `test` merges them.
      const listing = server?.test
        ? await server.test(credential)
        : await listModels(provider, credential)
      setTested({
        url: def.form?.shownAddress(credential) ?? '',
        names: listing.models.filter((m) => !m.image).map((m) => m.label),
        // The models that make pictures (the local server's: found by their id, or named).
        images: listing.models.filter((m) => m.image).map((m) => m.label),
      })
    } catch (err) {
      setError(asProviderError(err))
    } finally {
      setTesting(false)
    }
  }

  return (
    <form
      className="card keyform"
      onSubmit={(e) => void submit(e)}
      noValidate
      aria-label={t('key.title', { provider: def.label })}
    >
      {server && (
        <div className="field">
          <label htmlFor={`${base}-serverName`}>{t('srv.name')}</label>
          <div className="field__row">
            <input
              id={`${base}-serverName`}
              name="serverName"
              className="input"
              data-testid="server-name"
              autoComplete="off"
              maxLength={MAX_SERVER_NAME}
              value={name}
              aria-invalid={nameTaken || undefined}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <p className="hint">{t('srv.nameHint')}</p>
          {nameTaken && <p className="error">{t('srv.nameTaken')}</p>}
        </div>
      )}
      {def.fields.map((f) => {
        const id = `${base}-${f.name}`
        const invalid = missing.includes(f.name)
        if (f.headers)
          return (
            <HeadersField
              key={f.name}
              id={id}
              rows={headerRows}
              onRows={(rows) => {
                setHeaderRows(rows)
                setTested(undefined)
              }}
              editing={editing}
            />
          )
        return (
          <div className="field" key={f.name}>
            <label htmlFor={id}>{t(f.label)}</label>
            <div className="field__row">
              {f.options ? (
                <select
                  id={id}
                  name={f.name}
                  className="select"
                  value={values[f.name] ?? ''}
                  onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
                >
                  {f.options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {t(o.label)}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id={id}
                  name={f.name}
                  className="input"
                  type={f.secret && !shown[f.name] ? 'password' : 'text'}
                  inputMode={f.numeric ? 'numeric' : f.name === 'baseUrl' ? 'url' : undefined}
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  placeholder={f.placeholder}
                  value={values[f.name] ?? ''}
                  aria-invalid={invalid || undefined}
                  onChange={(e) => {
                    setValues((v) => ({ ...v, [f.name]: e.target.value }))
                    setTested(undefined)
                  }}
                />
              )}
              {f.secret && (
                <RevealButton
                  shown={Boolean(shown[f.name])}
                  onToggle={() => setShown((v) => ({ ...v, [f.name]: !v[f.name] }))}
                />
              )}
            </div>
            {f.hint && <p className="hint">{t(f.hint)}</p>}
            {f.name === 'baseUrl' && server && (
              <p className="hint" data-testid="address-help">
                {t('srv.addressHelp')}
              </p>
            )}
            {f.secret && editing && <p className="hint">{t('srv.keepSecret')}</p>}
            {missing.includes(f.name) && <p className="error">{t('key.required')}</p>}
          </div>
        )
      })}
      {def.form?.help === 'local' ? (
        <LocalServerHelp more={def.keyUrl} />
      ) : def.form?.help === 'gateway' ? (
        <GatewayHelp docs={def.keyUrl} />
      ) : (
        <p className="hint">
          <a href={def.keyUrl} target="_blank" rel="noopener noreferrer">
            {t('key.getKey')} ↗
          </a>
        </p>
      )}
      <p className="hint">{t(def.form ? 'local.note' : 'key.note')}</p>
      {error && <ErrorText error={error} />}
      {tested && (
        <p className="note keyform__tested" role="status">
          {t('local.testOk', {
            url: tested.url,
            count: tested.names.length,
            models:
              tested.names.slice(0, TESTED_NAMES).join(', ') +
              (tested.names.length > TESTED_NAMES ? ', …' : ''),
          })}
          {tested.images.length > 0 && (
            <>
              <br />
              <span data-testid="tested-images">
                {t('local.testImages', { models: tested.images.join(', ') })}
              </span>
            </>
          )}
        </p>
      )}
      <div className="keyform__actions">
        {def.form?.test && (
          <button
            type="button"
            className="btn"
            disabled={testing || checking}
            onClick={() => void test()}
          >
            {testing ? t('local.testing') : t('local.test')}
          </button>
        )}
        <button type="submit" className="btn btn--primary" disabled={checking || testing}>
          {checking ? t('key.checking') : t('key.connect')}
        </button>
      </div>
    </form>
  )
}

/** What the key form knows of one of the person's servers (no secret). */
export interface ServerForm {
  name: string
  /** It is connected, and this is its form again. */
  editing: boolean
  /** Its form's values, no secret (`serverFormOf`). */
  values: Credential
  /** The names of its extra headers (their values are secrets: left empty, kept). */
  headerNames: string[]
  /** The names of the person's other servers (a name is one server's). */
  taken: string[]
  /** "Test connection" while editing: with the stored secrets merged in (`mergeServerEdit`). */
  test?: (typed: Credential) => Promise<Listing>
}

/**
 * A server's extra headers: rows of a name and a value - the value masked like a key (the eye
 * shows it), added and removed one by one. While a server is edited its names are shown and the
 * values are empty: empty keeps the stored value (while the address stays the same).
 */
const HeadersField = ({
  id,
  rows,
  onRows,
  editing,
}: {
  id: string
  rows: { name: string; value: string }[]
  onRows: (rows: { name: string; value: string }[]) => void
  editing: boolean
}) => {
  const { t } = useI18n()
  const [shown, setShown] = useState<Record<number, boolean>>({})
  const set = (at: number, patch: Partial<{ name: string; value: string }>) =>
    onRows(rows.map((r, i) => (i === at ? { ...r, ...patch } : r)))
  return (
    <fieldset className="field headers" data-testid="server-headers">
      <legend className="field__label">{t('key.headers')}</legend>
      {rows.map((r, i) => (
        <div className="headers__row" key={i}>
          <input
            id={i === 0 ? id : undefined}
            className="input headers__name"
            data-testid="header-name"
            aria-label={t('srv.headerName')}
            placeholder={t('srv.headerName')}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            maxLength={64}
            value={r.name}
            onChange={(e) => set(i, { name: e.target.value })}
          />
          <div className="field__row headers__value">
            <input
              className="input"
              data-testid="header-value"
              aria-label={t('srv.headerValue')}
              placeholder={t('srv.headerValue')}
              type={shown[i] ? 'text' : 'password'}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              value={r.value}
              onChange={(e) => set(i, { value: e.target.value })}
            />
            <RevealButton
              shown={Boolean(shown[i])}
              onToggle={() => setShown((v) => ({ ...v, [i]: !v[i] }))}
            />
          </div>
          <button
            type="button"
            className="btn btn--small headers__remove"
            aria-label={t('srv.headerRemove')}
            title={t('srv.headerRemove')}
            onClick={() => onRows(rows.filter((_, j) => j !== i))}
          >
            ×
          </button>
        </div>
      ))}
      {rows.length < HEADER_LIMITS.count && (
        <button
          type="button"
          className="btn btn--small"
          data-testid="header-add"
          onClick={() => onRows([...rows, { name: '', value: '' }])}
        >
          {t('srv.headerAdd')}
        </button>
      )}
      <p className="hint">{t('key.headersHint')}</p>
      {editing && rows.length > 0 && <p className="hint">{t('srv.keepSecret')}</p>}
    </fieldset>
  )
}

/**
 * Which address of a Cloudflare AI Gateway a page can call: one on the person's own domain that
 * allows this site - never Cloudflare's own host.
 */
const GatewayHelp = ({ docs }: { docs: string }) => {
  const { t } = useI18n()
  const origin = typeof location === 'undefined' ? 'https://agent.dudko.dev' : location.origin
  return (
    <div data-testid="gateway-help">
      <p className="hint">{t('cfg.help', { origin })}</p>
      <p className="hint">
        <a href={docs} target="_blank" rel="noopener noreferrer">
          {t('cfg.docs')} ↗
        </a>
      </p>
    </div>
  )
}

/** How many of the listed models "Test connection" names (then "…"; the count says how many). */
const TESTED_NAMES = 5

/** The help's sentences that go with a command. */
type HelpKey = 'local.help.ollamaMac' | 'local.help.ollamaLinux' | 'local.help.lmstudioApp'

/**
 * How to start each server so that this page may call it: its usual address, and the setting that
 * allows this page's origin (from each server's docs, read 2026-11-30). The commands are the
 * servers' own (not translated); the sentences around them are.
 */
const LocalServerHelp = ({ more }: { more: string }) => {
  const { t } = useI18n()
  const origin = typeof location === 'undefined' ? 'https://agent.dudko.dev' : location.origin
  // Each way to let the server accept this page: a sentence of the catalog (where one is needed)
  // and the server's own command, never translated.
  const rows: {
    name: string
    url: string
    allow: { say?: HelpKey; code?: string }[]
    note?: 'local.help.llamaNote'
  }[] = [
    {
      name: 'Ollama',
      url: 'http://localhost:11434/v1',
      allow: [
        { code: `OLLAMA_ORIGINS=${origin} ollama serve` },
        { say: 'local.help.ollamaMac', code: `launchctl setenv OLLAMA_ORIGINS "${origin}"` },
        { say: 'local.help.ollamaLinux', code: `Environment="OLLAMA_ORIGINS=${origin}"` },
      ],
    },
    {
      name: 'LM Studio',
      url: 'http://localhost:1234/v1',
      allow: [{ say: 'local.help.lmstudioApp' }, { code: 'lms server start --cors' }],
    },
    {
      name: 'llama.cpp (llama-server)',
      url: 'http://localhost:8080/v1',
      allow: [{ code: `llama-server -m model.gguf --port 8080 --cors-origins ${origin}` }],
      note: 'local.help.llamaNote',
    },
    {
      name: 'vLLM',
      url: 'http://localhost:8000/v1',
      allow: [{ code: `vllm serve <model> --allowed-origins '["${origin}"]'` }],
    },
  ]
  return (
    <details className="localhelp">
      <summary>{t('local.help.title')}</summary>
      <p className="hint">{t('local.help.intro', { origin })}</p>
      <ul className="localhelp__list" role="list">
        {rows.map((r) => (
          <li key={r.name} className="localhelp__server">
            <strong>{r.name}</strong>
            <p className="hint">
              {t('local.help.address')} <code>{r.url}</code>
            </p>
            <p className="hint">{t('local.help.allow')}</p>
            {r.allow.map((a) => (
              <Fragment key={a.say ?? a.code}>
                {a.say && <p className="hint">{t(a.say)}</p>}
                {a.code && <code className="localhelp__cmd">{a.code}</code>}
              </Fragment>
            ))}
            {r.note && <p className="hint">{t(r.note)}</p>}
          </li>
        ))}
      </ul>
      <p className="hint">{t('local.help.window')}</p>
      <p className="hint">{t('local.help.permission')}</p>
      <p className="hint">{t('local.help.safari')}</p>
      <p className="hint">{t('local.help.lan')}</p>
      <p className="hint">
        <a href={more} target="_blank" rel="noopener noreferrer">
          {t('local.help.more')} ↗
        </a>
      </p>
    </details>
  )
}

/**
 * The form of one of the person's servers: a new one, or - connected - its form again, with what
 * it holds but no secret (decrypted here for the moment it takes to read the non-secret fields:
 * nothing secret is put in React state). Connect checks the server (its listing) with the secrets
 * left empty taken from the stored credential only while the address is the same
 * (`mergeServerEdit`), then keeps it and the name.
 */
export const ServerKeyForm = ({
  provider,
  connected,
  onConnect,
  onName,
}: {
  provider: ServerProviderId
  connected: boolean
  onConnect: (credential: Credential) => Promise<void>
  /** The name the person gave it: kept in the list of servers. */
  onName: (name: string) => void
}) => {
  const [form, setForm] = useState<ServerForm | undefined>()
  useEffect(() => {
    let live = true
    const others = serverEntries()
      .filter((s) => s.id !== serverIdOf(provider))
      .map((s) => s.name)
    const named = serverEntries().find((s) => s.id === serverIdOf(provider))?.name ?? ''
    const stored = connected ? getCredential(provider) : Promise.resolve(undefined)
    void stored
      .catch(() => undefined)
      .then((credential) => {
        if (!live) return
        const shown = credential ? serverFormOf(credential) : { values: {}, headerNames: [] }
        setForm({
          name: named,
          editing: Boolean(credential),
          values: shown.values,
          headerNames: shown.headerNames,
          taken: others,
          // Decrypted again at the call, merged, and dropped.
          test: async (typed) => {
            const now = credential ? await getCredential(provider) : undefined
            return listModels(provider, now ? mergeServerEdit(now, typed) : typed)
          },
        })
      })
    return () => {
      live = false
    }
  }, [provider, connected])
  if (!form) return <p className="muted">…</p>
  return (
    <KeyForm
      provider={provider}
      server={form}
      onConnect={async (typed, name) => {
        const stored = form.editing ? await getCredential(provider) : undefined
        await onConnect(stored ? mergeServerEdit(stored, typed) : typed)
        // No name given: its address (`host:port`), which the person may change later.
        onName(name || addressName(typed.baseUrl))
      }}
    />
  )
}
