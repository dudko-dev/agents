import { useId, useState, type FormEvent } from 'react'
import { useI18n } from '../i18n/react.tsx'
import { asProviderError, type ProviderError } from '../providers/errors.ts'
import { toUserError } from '../providers/user-error.ts'
import { PROVIDERS, isCloudflareAccountId } from '../providers/registry.ts'
import type { Credential, ProviderId } from '../providers/types.ts'
import { BackIcon } from './Mark.tsx'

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

/**
 * A provider's credential form: its fields (secrets hidden until "Show"), where to get a key, and
 * Connect - which checks the key with the provider before anything is stored.
 */
export const KeyForm = ({
  provider,
  onConnect,
  onBack,
}: {
  provider: ProviderId
  onConnect: (credential: Credential) => Promise<void>
  onBack: () => void
}) => {
  const { t } = useI18n()
  const def = PROVIDERS[provider]
  const base = useId()
  const [values, setValues] = useState<Credential>(() =>
    Object.fromEntries(def.fields.map((f) => [f.name, f.defaultValue ?? ''])),
  )
  const [shown, setShown] = useState<Record<string, boolean>>({})
  const [missing, setMissing] = useState<string[]>([])
  const [badAccount, setBadAccount] = useState(false)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState<ProviderError | undefined>()

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const trimmed = Object.fromEntries(
      Object.entries(values)
        .map(([k, v]) => [k, v.trim()])
        .filter(([, v]) => v),
    ) as Credential
    const empty = def.fields.filter((f) => f.required && !trimmed[f.name]).map((f) => f.name)
    setMissing(empty)
    const accountWrong =
      provider === 'cloudflare' &&
      Boolean(trimmed.accountId) &&
      !isCloudflareAccountId(trimmed.accountId)
    setBadAccount(accountWrong)
    if (empty.length || accountWrong) return
    setChecking(true)
    setError(undefined)
    try {
      await onConnect(trimmed)
    } catch (err) {
      setError(asProviderError(err))
    } finally {
      setChecking(false)
    }
  }

  return (
    <form className="card keyform" onSubmit={(e) => void submit(e)} noValidate>
      <div className="keyform__head">
        <button
          type="button"
          className="iconbtn"
          onClick={onBack}
          aria-label={t('key.back')}
          title={t('key.back')}
        >
          <BackIcon />
        </button>
        <h2>{t('key.title', { provider: def.label })}</h2>
      </div>
      {def.fields.map((f) => {
        const id = `${base}-${f.name}`
        const invalid = missing.includes(f.name) || (f.name === 'accountId' && badAccount)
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
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  placeholder={f.placeholder}
                  value={values[f.name] ?? ''}
                  aria-invalid={invalid || undefined}
                  onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
                />
              )}
              {f.secret && (
                <button
                  type="button"
                  className="field__reveal"
                  aria-label={shown[f.name] ? t('key.hide') : t('key.show')}
                  title={shown[f.name] ? t('key.hide') : t('key.show')}
                  aria-pressed={Boolean(shown[f.name])}
                  onClick={() => setShown((s) => ({ ...s, [f.name]: !s[f.name] }))}
                >
                  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
                    <path
                      d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinejoin="round"
                    />
                    <circle
                      cx="12"
                      cy="12"
                      r="3"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                    />
                    {shown[f.name] && (
                      <path
                        d="M4 4l16 16"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                      />
                    )}
                  </svg>
                </button>
              )}
            </div>
            {f.hint && <p className="hint">{t(f.hint)}</p>}
            {missing.includes(f.name) && <p className="error">{t('key.required')}</p>}
            {f.name === 'accountId' && badAccount && <p className="error">{t('cf.badAccount')}</p>}
          </div>
        )
      })}
      <p className="hint">
        <a href={def.keyUrl} target="_blank" rel="noopener noreferrer">
          {t('key.getKey')} ↗
        </a>
      </p>
      <p className="hint">{provider === 'cloudflare' ? t('cf.note') : t('key.note')}</p>
      {error && <ErrorText error={error} />}
      <button type="submit" className="btn btn--primary" disabled={checking}>
        {checking ? t('key.checking') : t('key.connect')}
      </button>
    </form>
  )
}
