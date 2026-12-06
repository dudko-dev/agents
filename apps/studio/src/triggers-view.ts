// The executor mode's words for triggers and human steps - pure, so the unit tests read them:
// a run's origin, a trigger's line, the form a human step asks for and the answer it sends.
import type {
  HumanAnswer,
  HumanField,
  HumanView,
  RunOrigin,
  Trigger,
  TriggerInit,
} from './executor.ts'

export const TRIGGER_NAME_PATTERN = /^[a-z][a-z0-9-]{0,39}$/

/** Who started a run, in words. */
export const originLabel = (o: RunOrigin | undefined): string =>
  !o || o.kind === 'api'
    ? 'by hand'
    : o.kind === 'schedule'
      ? `schedule ${o.trigger}`
      : o.kind === 'webhook'
        ? `webhook ${o.trigger}`
        : `file ${o.trigger}`

const at = (ms: number): string =>
  new Date(ms).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })

/** What a trigger does, in one line (never a token: the executor sends none). */
export const triggerDetail = (t: Trigger): string => {
  if (t.kind === 'schedule') {
    const next = t.paused ? 'paused' : t.nextAt ? `next ${at(t.nextAt)}` : 'no next slot'
    return `${t.cron} (UTC) · ${next}`
  }
  const token = t.tokenSet
    ? `token: secret ${t.secret}`
    : `no token yet: set the Worker secret ${t.secret}`
  return `POST ${t.path} · ${token}`
}

export const KIND_WORD: Record<Trigger['kind'], string> = {
  schedule: 'Schedule',
  webhook: 'Webhook',
  file: 'File upload',
}

/** The trigger the add form describes, or what is missing. */
export const triggerInitOf = (f: {
  name: string
  kind: Trigger['kind']
  pipeline: string
  cron: string
  input: string
}): { ok: true; init: TriggerInit } | { ok: false; problem: string } => {
  const name = f.name.trim()
  if (!TRIGGER_NAME_PATTERN.test(name)) {
    return {
      ok: false,
      problem: 'A name: lower-case letters, digits and -, starting with a letter.',
    }
  }
  if (f.kind === 'schedule') {
    if (f.cron.trim().split(/\s+/).length !== 5) {
      return { ok: false, problem: 'A cron expression: five fields, in UTC (e.g. 0 6 * * 1-5).' }
    }
    if (!f.input.trim()) return { ok: false, problem: 'The request each scheduled run gets.' }
    return {
      ok: true,
      init: {
        name,
        kind: 'schedule',
        pipeline: f.pipeline,
        version: 'latest',
        cron: f.cron.trim(),
        input: f.input,
      },
    }
  }
  return { ok: true, init: { name, kind: f.kind, pipeline: f.pipeline, version: 'latest' } }
}

export type FormValues = Record<string, string | boolean>

/** The form's first values: each field's default, else empty. */
export const initialValues = (fields: HumanField[]): FormValues =>
  Object.fromEntries(
    fields.map((f) => [
      f.id,
      f.type === 'checkbox'
        ? f.default === true
        : f.default !== undefined
          ? String(f.default)
          : f.type === 'select'
            ? (f.options?.[0] ?? '')
            : '',
    ]),
  )

/** The answer a person's form makes: values typed as the step asks; what is missing, if any. */
export const answerOf = (
  h: HumanView,
  decision: HumanAnswer['decision'],
  note: string,
  values: FormValues,
): { ok: true; answer: HumanAnswer } | { ok: false; problem: string } => {
  const out: Record<string, string | number | boolean> = {}
  for (const f of h.spec.fields) {
    const v = values[f.id]
    if (f.type === 'checkbox') {
      out[f.id] = v === true
      continue
    }
    const text = typeof v === 'string' ? v.trim() : ''
    if (!text) {
      if (f.required && decision === 'approve')
        return { ok: false, problem: `${f.label} is required.` }
      continue
    }
    if (f.type === 'number') {
      const n = Number(text)
      if (!Number.isFinite(n)) return { ok: false, problem: `${f.label}: a number.` }
      out[f.id] = n
    } else out[f.id] = text
  }
  const clean = note.trim()
  return {
    ok: true,
    answer: {
      decision,
      ...(clean ? { note: clean } : {}),
      ...(Object.keys(out).length ? { values: out } : {}),
    },
  }
}

/** How long a waiting step has left, in words. */
export const timeLeft = (deadline: number, now: number): string => {
  const ms = deadline - now
  if (ms <= 0) return 'time is up'
  const min = Math.round(ms / 60_000)
  if (min < 60) return `${Math.max(1, min)} min left`
  const h = Math.round(min / 60)
  return h < 48 ? `${h} h left` : `${Math.round(h / 24)} days left`
}

/** What happens when nobody answers in time. */
export const onTimeoutText = (h: HumanView): string =>
  h.spec.onTimeout === 'fail'
    ? 'the run fails at this step'
    : h.spec.onTimeout === 'approve'
      ? 'it is approved'
      : 'it is rejected'
