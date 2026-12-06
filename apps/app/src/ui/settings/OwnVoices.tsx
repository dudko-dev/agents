import { useEffect, useRef, useState } from 'react'
import type { MessageKey } from '../../i18n/en.ts'
import { useI18n } from '../../i18n/react.tsx'
import { localVoiceBaseOf } from '../../providers/local.ts'
import { PROVIDERS } from '../../providers/registry.ts'
import { toUserError } from '../../providers/user-error.ts'
import { getCredential } from '../../state/vault.ts'
import { forgetClip, keepClip } from '../../voice-clone/clips.ts'
import {
  CLIP_LIMITS,
  MAX_OWN_VOICES,
  VOICE_NAME,
  type OwnVoice,
  type VoiceApi,
} from '../../voice-clone/own.ts'
import {
  VoiceConsentError,
  VoiceInputRefused,
  createServerVoice,
  deleteServerVoice,
} from '../../voice-clone/server.ts'

/** A failure in words: the app's own refusal, else the server's status / no answer. */
const sayError = (err: unknown): { key: MessageKey; params?: Record<string, string | number> } => {
  if (err instanceof VoiceConsentError) return { key: 'own.consentFirst' }
  if (err instanceof VoiceInputRefused)
    return { key: err.problem === 'name' ? 'own.errName' : 'own.errClip' }
  const said = toUserError(err)
  // A run's "no answer" sentence names the chat; here it is the voice server.
  return said.key === 'err.network' ? { key: 'err.localRun' } : said
}

const HOWS: { value: VoiceApi; label: MessageKey }[] = [
  { value: 'vllm', label: 'own.howVllm' },
  { value: 'chatterbox', label: 'own.howChatterbox' },
  { value: 'named', label: 'own.howNamed' },
]

/**
 * Settings → Voice, "A voice of your own": voices for read aloud made on the person's OWN server
 * (the local server's address, or its voice server) from a short clip of theirs - or one that
 * server already has, named. THE CONSENT GATE: the clip controls (Record, Choose a file) and
 * Create stay disabled until the person ticks that the voice is theirs or that they have the
 * speaker's permission; unticking drops a clip already made. The clip goes to that server only
 * (`voice-clone/server.ts`), and is kept here only when the person ticks "Keep the clip". A voice
 * made from a clip is labelled "cloned" here and in the voice list; Delete deletes the kept clip
 * and asks the server to delete the voice where its API can.
 */
export function OwnVoices({
  localConnected,
  voices,
  onVoices,
}: {
  localConnected: boolean
  voices: OwnVoice[]
  onVoices: (change: (stored: OwnVoice[]) => OwnVoice[]) => void
}) {
  const { t } = useI18n()
  const [how, setHow] = useState<VoiceApi>('vllm')
  const [name, setName] = useState('')
  const [consent, setConsent] = useState(false)
  const [keep, setKeep] = useState(false)
  const [clip, setClip] = useState<Blob | undefined>()
  const [clipUrl, setClipUrl] = useState<string | undefined>()
  const [recording, setRecording] = useState(false)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<{ key: MessageKey; params?: Record<string, string | number> }>()
  const [error, setError] = useState(false)
  const [asking, setAsking] = useState<string | undefined>()
  const [where, setWhere] = useState('')
  const recorder = useRef<MediaRecorder | undefined>(undefined)
  const fileInput = useRef<HTMLInputElement>(null)
  const fromClip = how !== 'named'

  // The address the clip would go to, said before anything is sent.
  useEffect(() => {
    let live = true
    if (localConnected)
      void getCredential('local').then((c) => {
        try {
          if (live && c) setWhere(localVoiceBaseOf(c))
        } catch {
          if (live) setWhere('')
        }
      })
    return () => {
      live = false
    }
  }, [localConnected])

  const dropClip = () => {
    recorder.current?.stop()
    setClip(undefined)
    setClipUrl((url) => {
      if (url) URL.revokeObjectURL(url)
      return undefined
    })
  }
  useEffect(() => () => dropClip(), [])

  const takeClip = (blob: Blob) => {
    if (blob.size === 0 || blob.size > CLIP_LIMITS.maxBytes || !blob.type.startsWith('audio/')) {
      setError(true)
      setSaid({ key: 'own.errClip' })
      return
    }
    dropClip()
    setClip(blob)
    setClipUrl(URL.createObjectURL(blob))
    setSaid(undefined)
  }

  const record = async () => {
    if (!consent) return
    setSaid(undefined)
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch {
      setError(true)
      setSaid({ key: 'own.micRefused' })
      return
    }
    const parts: Blob[] = []
    const rec = new MediaRecorder(stream)
    recorder.current = rec
    rec.ondataavailable = (e) => e.data.size > 0 && parts.push(e.data)
    rec.onstop = () => {
      for (const track of stream.getTracks()) track.stop()
      recorder.current = undefined
      setRecording(false)
      const blob = new Blob(parts, { type: rec.mimeType || 'audio/webm' })
      if (blob.size > 0) takeClip(blob)
    }
    rec.start()
    setRecording(true)
    window.setTimeout(() => rec.state === 'recording' && rec.stop(), CLIP_LIMITS.maxRecordMs)
  }

  const taken = voices.some((v) => v.name === name.trim())
  const nameOk = VOICE_NAME.test(name.trim()) && !taken
  const ready =
    localConnected &&
    nameOk &&
    !busy &&
    !recording &&
    voices.length < MAX_OWN_VOICES &&
    (!fromClip || (consent && !!clip))

  const create = async () => {
    if (!ready) return
    setBusy(true)
    setSaid(undefined)
    setError(false)
    const voiceName = name.trim()
    try {
      const credential = await getCredential('local')
      if (!credential) throw new Error('no credential')
      await createServerVoice({
        credential,
        api: how,
        name: voiceName,
        clip: fromClip ? clip : undefined,
        consent: fromClip ? consent : true,
      })
      const kept = fromClip && keep && clip ? await keepClip(voiceName, clip) : false
      onVoices((stored) => [
        ...stored.filter((v) => v.name !== voiceName),
        { name: voiceName, api: how, cloned: fromClip, kept, createdAt: Date.now() },
      ])
      dropClip()
      setName('')
      setConsent(false)
      setKeep(false)
      setSaid({
        key: fromClip && keep && !kept ? 'own.createdNotKept' : 'own.created',
        params: { name: voiceName },
      })
    } catch (err) {
      setError(true)
      const reason = sayError(err)
      setSaid({ key: 'own.failed', params: { reason: t(reason.key, reason.params) } })
    } finally {
      setBusy(false)
    }
  }

  const remove = async (voice: OwnVoice) => {
    setAsking(undefined)
    setBusy(true)
    setSaid(undefined)
    setError(false)
    let result: MessageKey = voice.api === 'named' ? 'own.deletedNamed' : 'own.deleted'
    try {
      const credential = await getCredential('local')
      if (credential && voice.api !== 'named')
        await deleteServerVoice({ credential, api: voice.api, name: voice.name })
    } catch {
      // Deleted here all the same; the server may still hold it - said so.
      result = 'own.deleteUnreached'
      setError(true)
    }
    await forgetClip(voice.name).catch(() => {})
    onVoices((stored) => stored.filter((v) => v.name !== voice.name))
    setSaid({ key: result, params: { name: voice.name } })
    setBusy(false)
  }

  const server = PROVIDERS.local.label
  return (
    <div className="ownvoices" data-testid="own-voices">
      <h3 className="subsection-title">{t('own.title')}</h3>
      {!localConnected ? (
        <p className="note">{t('own.needServer', { server })}</p>
      ) : (
        <>
          <p className="muted">{t('own.lead', { server, url: where || '…' })}</p>
          {voices.length > 0 && (
            <ul className="ownvoices__list" aria-label={t('own.title')}>
              {voices.map((v) => (
                <li key={v.name} className="ownvoices__row" data-testid="own-voice">
                  <span className="ownvoices__name">
                    {v.cloned
                      ? t('own.cloned', { name: v.name })
                      : t('own.onServer', { name: v.name })}
                    {v.kept && <span className="muted small"> · {t('own.kept')}</span>}
                  </span>
                  {asking === v.name ? (
                    <span className="ownvoices__ask" role="group">
                      <span className="small">{t('own.deleteAsk', { name: v.name })}</span>
                      <button
                        type="button"
                        className="btn btn--small btn--danger"
                        disabled={busy}
                        onClick={() => void remove(v)}
                      >
                        {t('common.delete')}
                      </button>
                      <button
                        type="button"
                        className="btn btn--small"
                        onClick={() => setAsking(undefined)}
                      >
                        {t('common.cancel')}
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="btn btn--small"
                      disabled={busy}
                      aria-label={`${t('common.delete')} ${v.name}`}
                      onClick={() => setAsking(v.name)}
                    >
                      {t('common.delete')}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div className="fields ownvoices__add">
            <label className="field">
              <span className="field__label">{t('own.how')}</span>
              <select
                className="select"
                data-testid="own-how"
                value={how}
                onChange={(e) => {
                  setHow(e.target.value as VoiceApi)
                  setSaid(undefined)
                }}
              >
                {HOWS.map((h) => (
                  <option key={h.value} value={h.value}>
                    {t(h.label)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field__label">{t('own.name')}</span>
              <input
                className="input"
                data-testid="own-name"
                value={name}
                maxLength={40}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={(name.trim() !== '' && !nameOk) || undefined}
                onChange={(e) => setName(e.target.value)}
              />
              <span className="hint">{taken ? t('own.errTaken') : t('own.nameHint')}</span>
            </label>
            {fromClip && (
              <>
                {/* The consent comes first: nothing below records or sends before it is ticked. */}
                <label className="check ownvoices__consent">
                  <input
                    type="checkbox"
                    data-testid="own-consent"
                    checked={consent}
                    onChange={(e) => {
                      setConsent(e.target.checked)
                      // Unticked: a clip already made is dropped, never sent.
                      if (!e.target.checked) dropClip()
                    }}
                  />
                  <span>{t('own.consent')}</span>
                </label>
                {!consent && <p className="hint">{t('own.consentFirst')}</p>}
                <div className="ownvoices__clip">
                  {recording ? (
                    <button
                      type="button"
                      className="btn"
                      data-testid="own-stop"
                      onClick={() => recorder.current?.stop()}
                    >
                      {t('own.stop')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn"
                      data-testid="own-record"
                      disabled={!consent || busy}
                      onClick={() => void record()}
                    >
                      {t('own.record')}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn"
                    data-testid="own-pick"
                    disabled={!consent || busy || recording}
                    onClick={() => fileInput.current?.click()}
                  >
                    {t('own.pick')}
                  </button>
                  <input
                    ref={fileInput}
                    type="file"
                    accept="audio/*"
                    hidden
                    data-testid="own-file"
                    disabled={!consent}
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      e.target.value = ''
                      if (file && consent) takeClip(file)
                    }}
                  />
                </div>
                <p className="hint">
                  {t('own.clipHint', { seconds: CLIP_LIMITS.maxRecordMs / 1000 })}
                </p>
                {clipUrl && (
                  <audio
                    className="ownvoices__audio"
                    controls
                    src={clipUrl}
                    data-testid="own-clip"
                  />
                )}
                <label className="check">
                  <input
                    type="checkbox"
                    data-testid="own-keep"
                    checked={keep}
                    disabled={!consent}
                    onChange={(e) => setKeep(e.target.checked)}
                  />
                  <span>{t('own.keep')}</span>
                </label>
                <p className="hint">{t('own.keepHint')}</p>
              </>
            )}
            <button
              type="button"
              className="btn btn--primary"
              data-testid="own-create"
              disabled={!ready}
              onClick={() => void create()}
            >
              {busy ? t('common.working') : fromClip ? t('own.create') : t('own.add')}
            </button>
          </div>
        </>
      )}
      {said && (
        <p
          className={error ? 'error' : 'note'}
          role={error ? 'alert' : 'status'}
          data-testid="own-said"
        >
          {t(said.key, said.params)}
        </p>
      )}
    </div>
  )
}
