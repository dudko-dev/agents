import { useCallback, useEffect, useRef, useState } from 'react'
import {
  micProblemOf,
  recordingSupported,
  startRecording,
  type MicProblem,
  type RecordedAudio,
  type Recording,
  type RecordingDeps,
} from '@dudko.dev/agent-web-ui'

export interface UseAudioRecorderOptions extends RecordingDeps {
  /** The longest recording (default five minutes): it is then stopped and kept. */
  maxMs?: number
}

export interface UseAudioRecorderReturn {
  /** This browser can record (`getUserMedia` and `MediaRecorder`). */
  supported: boolean
  /** `starting`: the permission is being asked; `stopping`: the last bytes are being collected. */
  state: 'idle' | 'starting' | 'recording' | 'stopping'
  /** Milliseconds recorded so far (while recording). */
  elapsedMs: number
  /** Why the last start failed. */
  error: MicProblem | undefined
  /** A recording that reached `maxMs` and was stopped by itself, waiting to be taken. */
  limited: RecordedAudio | undefined
  /** Ask for the microphone and record (call it from a tap). */
  start: () => Promise<void>
  /** Stop and get the audio; undefined when nothing was being recorded. */
  stop: () => Promise<RecordedAudio | undefined>
  /** Throw the recording away. */
  cancel: () => void
  /** Forget `limited` and `error`. */
  clear: () => void
}

/**
 * Record from the microphone (a voice message): the permission is asked at `start`, every track
 * is stopped when the recording ends - `stop`, `cancel`, `maxMs`, a failure, or unmount.
 */
export const useAudioRecorder = (options: UseAudioRecorderOptions = {}): UseAudioRecorderReturn => {
  const opts = useRef(options)
  opts.current = options
  const [state, setState] = useState<UseAudioRecorderReturn['state']>('idle')
  const [elapsedMs, setElapsed] = useState(0)
  const [error, setError] = useState<MicProblem | undefined>()
  const [limited, setLimited] = useState<RecordedAudio | undefined>()
  const rec = useRef<Recording | undefined>(undefined)
  const pending = useRef(false)
  const gone = useRef(false)

  useEffect(() => {
    if (state !== 'recording') return
    const at = rec.current?.startedAt ?? Date.now()
    const now = opts.current.now ?? Date.now
    setElapsed(Math.max(0, now() - at))
    const id = setInterval(() => setElapsed(Math.max(0, now() - at)), 250)
    return () => clearInterval(id)
  }, [state])

  const start = useCallback(async () => {
    if (rec.current || pending.current) return
    pending.current = true
    setError(undefined)
    setLimited(undefined)
    setState('starting')
    try {
      const started = await startRecording({
        ...opts.current,
        onLimit: () => {
          const r = rec.current
          rec.current = undefined
          setState('stopping')
          void r
            ?.stop()
            .then(
              (audio) => !gone.current && setLimited(audio),
              () => undefined,
            )
            .finally(() => !gone.current && setState('idle'))
        },
      })
      if (gone.current) return started.cancel()
      rec.current = started
      setState('recording')
    } catch (err) {
      if (!gone.current) {
        setError(micProblemOf(err))
        setState('idle')
      }
    } finally {
      pending.current = false
    }
  }, [])

  const stop = useCallback(async () => {
    const r = rec.current
    if (!r) return undefined
    rec.current = undefined
    setState('stopping')
    try {
      return await r.stop()
    } catch {
      return undefined
    } finally {
      if (!gone.current) setState('idle')
    }
  }, [])

  const cancel = useCallback(() => {
    const r = rec.current
    rec.current = undefined
    r?.cancel()
    setLimited(undefined)
    setState('idle')
  }, [])

  useEffect(() => {
    gone.current = false
    return () => {
      gone.current = true
      rec.current?.cancel()
      rec.current = undefined
    }
  }, [])

  return {
    supported: recordingSupported(options),
    state,
    elapsedMs,
    error,
    limited,
    start,
    stop,
    cancel,
    clear: () => {
      setLimited(undefined)
      setError(undefined)
    },
  }
}
