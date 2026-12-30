import { useEffect, useRef, useState } from 'react'
import { useDeviceModel, useWebgpu } from '../../device-models/client.ts'
import { DEVICE_CLONE_MODELS, DEVICE_MODELS } from '../../device-models/models.ts'
import { formatBytes } from '../../i18n/format.ts'
import type { MessageKey } from '../../i18n/en.ts'
import { useI18n } from '../../i18n/react.tsx'
import { MAX_DEVICE_VOICES } from '../../state/settings.ts'
import type { VoiceSettings } from '../../state/use-voice.ts'
import { forgetDeviceClip, keepDeviceClip } from '../../voice-clone/device-voices.ts'
import { CLIP_LIMITS, VOICE_NAME } from '../../voice-clone/own.ts'
import { DeviceModel } from './DeviceModel.tsx'

/**
 * Settings → Voice, "Your voice on this device": a voice made HERE from a short clip of the
 * person's (Chatterbox on the graphics chip, `device-models/`) - only where WebGPU gives an
 * adapter. The same consent as "A voice of your own" (#293): it is what the person does - their own
 * clip, recorded or chosen here, under the one instruction line (`own.consent`); nothing to tick.
 * The clip is KEPT ON THIS DEVICE (it is what the voice is made of each time) and is never sent
 * anywhere; Delete deletes it. Reading aloud in it is chosen under Read aloud above.
 */
export function DeviceVoices({ voice }: { voice: VoiceSettings }) {
  const { t, locale } = useI18n()
  const webgpu = useWebgpu()
  const model = voice.cloneModel
  const ready = useDeviceModel(model).state === 'ready'
  const [name, setName] = useState('')
  const [clip, setClip] = useState<Blob | undefined>()
  const [recording, setRecording] = useState(false)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<{ key: MessageKey; params?: Record<string, string> }>()
  const [asking, setAsking] = useState<string | undefined>()
  const recorder = useRef<MediaRecorder | undefined>(undefined)
  const fileInput = useRef<HTMLInputElement>(null)
  useEffect(() => () => recorder.current?.stop(), [])
  if (webgpu !== true) return null

  const takeClip = (blob: Blob) => {
    if (blob.size === 0 || blob.size > CLIP_LIMITS.maxBytes || !blob.type.startsWith('audio/')) {
      setClip(undefined)
      return setSaid({ key: 'own.errClip' })
    }
    setClip(blob)
    setSaid(undefined)
  }
  const record = async () => {
    setSaid(undefined)
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch {
      return setSaid({ key: 'own.micRefused' })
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

  const trimmed = name.trim()
  const taken = voice.deviceVoices.some((v) => v.name === trimmed)
  const canMake =
    ready &&
    !!clip &&
    VOICE_NAME.test(trimmed) &&
    !taken &&
    !busy &&
    !recording &&
    voice.deviceVoices.length < MAX_DEVICE_VOICES

  const make = async () => {
    if (!canMake || !clip) return
    setBusy(true)
    // The voice IS its clip on this device: not kept, not made.
    const kept = await keepDeviceClip(trimmed, clip)
    if (kept) {
      voice.onDeviceVoices((stored) => [
        ...stored.filter((v) => v.name !== trimmed),
        { name: trimmed, createdAt: Date.now() },
      ])
      setSaid({ key: 'dv.created', params: { name: trimmed, option: t('voice.readClone') } })
      setName('')
      setClip(undefined)
    } else setSaid({ key: 'dv.notKept' })
    setBusy(false)
  }
  const remove = async (gone: string) => {
    setAsking(undefined)
    await forgetDeviceClip(gone).catch(() => undefined)
    voice.onDeviceVoices((stored) => stored.filter((v) => v.name !== gone))
    if (voice.cloneVoice === gone) voice.onCloneVoice(undefined)
    setSaid({ key: 'dv.deleted', params: { name: gone } })
  }

  return (
    <div
      className="fields ownvoices"
      data-testid="device-voices"
      // A clip being recorded or held, or a voice being made: a reload would lose it.
      data-unsaved={recording || clip || busy ? '' : undefined}
    >
      <h3 className="subsection-title">{t('dv.title')}</h3>
      <p className="muted small">{t(DEVICE_MODELS[model].clone ? 'dv.leadMany' : 'dv.lead')}</p>
      {/* Each model a separate choice (the lighter Turbo, or the first); the voices are clips,
          so either reads every voice made here. */}
      <label className="field">
        <span className="field__label">{t('dv.model')}</span>
        <select
          className="select"
          data-testid="device-clone-model"
          value={model}
          onChange={(e) => voice.onCloneModel(e.target.value as typeof model)}
        >
          {DEVICE_CLONE_MODELS.map((id) => (
            <option key={id} value={id}>
              {DEVICE_MODELS[id].label}
            </option>
          ))}
        </select>
      </label>
      <DeviceModel key={model} id={model} />
      {ready && (
        <>
          {voice.deviceVoices.length > 0 && (
            <ul className="ownvoices__list" data-testid="device-voice-list">
              {voice.deviceVoices.map((v) => (
                <li key={v.name} className="ownvoices__item">
                  <span>{t('own.cloned', { name: v.name })}</span>
                  {asking === v.name ? (
                    <span className="ownvoices__ask" role="alertdialog">
                      <span>{t('dv.deleteAsk', { name: v.name })}</span>
                      <button
                        type="button"
                        className="btn btn--small btn--danger"
                        onClick={() => void remove(v.name)}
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
                      onClick={() => setAsking(v.name)}
                    >
                      {t('common.delete')}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <label className="field">
            <span className="field__label">{t('own.name')}</span>
            <input
              className="input"
              data-testid="device-voice-name"
              value={name}
              maxLength={40}
              onChange={(e) => setName(e.target.value)}
            />
            <span className="muted small">{taken ? t('own.errTaken') : t('own.nameHint')}</span>
          </label>
          <div className="ownvoices__clip">
            <button
              type="button"
              className="btn"
              data-testid="device-voice-record"
              onClick={() => (recording ? recorder.current?.stop() : void record())}
            >
              {recording ? t('own.stop') : t('own.record')}
            </button>
            <button type="button" className="btn" onClick={() => fileInput.current?.click()}>
              {t('own.pick')}
            </button>
            <input
              ref={fileInput}
              type="file"
              accept="audio/*"
              hidden
              data-testid="device-voice-file"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) takeClip(f)
                e.target.value = ''
              }}
            />
          </div>
          <p className="muted small">
            {t('own.clipHint', { seconds: CLIP_LIMITS.maxRecordMs / 1000 })}
          </p>
          {clip && (
            <p className="note" role="status" data-testid="device-voice-clip">
              {t('dv.clipReady', { size: formatBytes(locale, clip.size) })}
            </p>
          )}
          <p className="note" data-testid="device-voice-consent">
            {t('own.consent')}
          </p>
          <button
            type="button"
            className="btn btn--primary"
            data-testid="device-voice-make"
            disabled={!canMake}
            onClick={() => void make()}
          >
            {t('own.create')}
          </button>
        </>
      )}
      {said && (
        <p className="small" role="status" data-testid="device-voice-said">
          {t(said.key, said.params)}
        </p>
      )}
    </div>
  )
}
