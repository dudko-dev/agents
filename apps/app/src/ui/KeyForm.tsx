import { Fragment, useId, useState, type FormEvent } from 'react'
import { useI18n } from '../i18n/react.tsx'
import { asProviderError, type ProviderError } from '../providers/errors.ts'
import { toUserError } from '../providers/user-error.ts'
import { checkLocalUrl } from '../providers/local-url.ts'
import { PROVIDERS, listModels } from '../providers/registry.ts'
import type { Credential, ProviderId } from '../providers/types.ts'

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
  onConnect,
}: {
  provider: ProviderId
  onConnect: (credential: Credential) => Promise<void>
}) => {
  const { t } = useI18n()
  const def = PROVIDERS[provider]
  const base = useId()
  const [values, setValues] = useState<Credential>(() =>
    Object.fromEntries(def.fields.map((f) => [f.name, f.defaultValue ?? ''])),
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
        .map(([k, v]) => [k, v.trim()])
        .filter(([, v]) => v),
    ) as Credential
    const empty = def.fields.filter((f) => f.required && !trimmed[f.name]).map((f) => f.name)
    setMissing(empty)
    return empty.length ? undefined : trimmed
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const credential = filled()
    if (!credential) return
    setChecking(true)
    setError(undefined)
    setTested(undefined)
    try {
      await onConnect(credential)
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
      const listing = await listModels(provider, credential)
      // The address as the app will use it (a pasted endpoint is cut to its base, no path → /v1).
      const checked = checkLocalUrl(credential.baseUrl ?? '')
      setTested({
        url: checked.ok ? checked.url : (credential.baseUrl ?? ''),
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
      {def.fields.map((f) => {
        const id = `${base}-${f.name}`
        const invalid = missing.includes(f.name)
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
            {missing.includes(f.name) && <p className="error">{t('key.required')}</p>}
          </div>
        )
      })}
      {def.form?.help === 'local' ? (
        <LocalServerHelp more={def.keyUrl} />
      ) : (
        <p className="hint">
          <a href={def.keyUrl} target="_blank" rel="noopener noreferrer">
            {t('key.getKey')} ↗
          </a>
        </p>
      )}
      <p className="hint">{t(def.form?.help === 'local' ? 'local.note' : 'key.note')}</p>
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
