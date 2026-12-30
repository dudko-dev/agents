import { useEffect, useRef, useState } from 'react'
import type { MessageKey } from '../../i18n/en.ts'
import { formatBytes } from '../../i18n/format.ts'
import { useI18n } from '../../i18n/react.tsx'
import { localBaseUrlOf } from '../../providers/local.ts'
import { PROVIDERS } from '../../providers/registry.ts'
import { toUserError } from '../../providers/user-error.ts'
import { getCredential } from '../../state/vault.ts'
import { forgetClip, keepClip } from '../../voice-clone/clips.ts'
import {
  CLIP_LIMITS,
  MAX_OWN_VOICES,
  VOICE_NAME,
  voicesOn,
  type OwnVoice,
  type VoiceApi,
} from '../../voice-clone/own.ts'
import { serverIdOf, serverProvider, type ServerProviderId } from '../../providers/types.ts'
import {
  VoiceInputRefused,
  createServerVoice,
  deleteServerVoice,
} from '../../voice-clone/server.ts'

/** A failure in words: the app's own refusal, else the server's status / no answer. */
const sayError = (err: unknown): { key: MessageKey; params?: Record<string, string | number> } => {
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
 * server already has, named. The person's own action here is the consent (the owner's call,
 * 2026-12-06): one plain line says to use only one's own voice or one the speaker allowed -
 * nothing to tick. The clip goes to that server only
 * (`voice-clone/server.ts`), and is kept here only when the person ticks "Keep the clip". A voice
 * made from a clip is labelled "cloned" here and in the voice list; Delete deletes the kept clip
 * and asks the server to delete the voice where its API can.
 */
export function OwnVoices({
  server: serverId,
  voices: allVoices,
  onVoices,
  api,
  onApi,
}: {
  /** The person's server the voices are made on and kept for (`ownVoiceServer`); none: none. */
  server: ServerProviderId | undefined
  /** Every server's voices (a name is one voice across all of them). */
  voices: OwnVoice[]
  onVoices: (change: (stored: OwnVoice[]) => OwnVoice[]) => void
  /** Which voice API the server has (kept: the chat's `make_voice` uses it too). */
  api: VoiceApi
  onApi: (api: VoiceApi) => void
}) {
  const { t, locale } = useI18n()
  const how = api
  const setHow = onApi
  const [name, setName] = useState('')
  const [keep, setKeep] = useState(false)
  const [clip, setClip] = useState<Blob | undefined>()
  const [recording, setRecording] = useState(false)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<{ key: MessageKey; params?: Record<string, string | number> }>()
  const [error, setError] = useState(false)
  const [asking, setAsking] = useState<string | undefined>()
  const [where, setWhere] = useState('')
  const recorder = useRef<MediaRecorder | undefined>(undefined)
  const fileInput = useRef<HTMLInputElement>(null)
  const fromClip = how !== 'named'
  const localConnected = serverId !== undefined
  const voices = voicesOn(allVoices, serverId)

  // The address the clip would go to, said before anything is sent.
  useEffect(() => {
    let live = true
    setWhere('')
    if (serverId)
      void getCredential(serverId).then((c) => {
        try {
          if (live && c) setWhere(localBaseUrlOf(c))
        } catch {
          if (live) setWhere('')
        }
      })
    return () => {
      live = false
    }
  }, [serverId])

  const dropClip = () => {
    recorder.current?.stop()
    setClip(undefined)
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
    setSaid(undefined)
  }

  const record = async () => {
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

  const taken = allVoices.some((v) => v.name === name.trim())
  const nameOk = VOICE_NAME.test(name.trim()) && !taken
  const ready =
    localConnected &&
    nameOk &&
    !busy &&
    !recording &&
    allVoices.length < MAX_OWN_VOICES &&
    (!fromClip || !!clip)

  const create = async () => {
    if (!ready || !serverId) return
    setBusy(true)
    setSaid(undefined)
    setError(false)
    const voiceName = name.trim()
    try {
      // This server's credential: the clip and its key go to this server only.
      const credential = await getCredential(serverId)
      if (!credential) throw new Error('no credential')
      await createServerVoice({
        credential,
        api: how,
        name: voiceName,
        clip: fromClip ? clip : undefined,
        origin: 'settings',
      })
      const kept = fromClip && keep && clip ? await keepClip(voiceName, clip) : false
      onVoices((stored) => [
        ...stored.filter((v) => v.name !== voiceName),
        {
          name: voiceName,
          server: serverIdOf(serverId),
          api: how,
          cloned: fromClip,
          kept,
          createdAt: Date.now(),
        },
      ])
      dropClip()
      setName('')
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
      // The server that holds it, with its own key.
      const credential = voice.server
        ? await getCredential(serverProvider(voice.server))
        : undefined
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

  const server = serverId ? PROVIDERS[serverId].label : PROVIDERS.local.label
  return (
    <div
      className="ownvoices"
      data-testid="own-voices"
      // A clip being recorded or held, or a voice being made: a reload would lose it.
      data-unsaved={recording || clip || busy ? '' : undefined}
    >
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
                {/* One plain instruction - nothing to tick: the person's own action is the consent. */}
                <p className="ownvoices__rule" data-testid="own-rule">
                  {t('own.consent')}
                </p>
                <p className="hint">{t('own.chatHint')}</p>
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
                      disabled={busy}
                      onClick={() => void record()}
                    >
                      {t('own.record')}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn"
                    data-testid="own-pick"
                    disabled={busy || recording}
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
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      e.target.value = ''
                      if (file) takeClip(file)
                    }}
                  />
                </div>
                <p className="hint">
                  {t('own.clipHint', { seconds: CLIP_LIMITS.maxRecordMs / 1000 })}
                </p>
                {/* What is held: its size, said - the clip is played nowhere and sent only on "Make". */}
                {clip && (
                  <p className="note" role="status" data-testid="own-clip">
                    {t('own.clipReady', { size: formatBytes(locale, clip.size) })}
                  </p>
                )}
                <label className="check">
                  <input
                    type="checkbox"
                    data-testid="own-keep"
                    checked={keep}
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
