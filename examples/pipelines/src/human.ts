// The "human" step: a node whose `settings.human` asks a PERSON instead of running an agent. The run
// parks at it (the visit `waiting`) until someone with the operator token answers from Studio -
// approve or reject with a note, or fill a short form - or until it times out to the outcome the
// node names. Built on the core's pause before a visit (`beforeNode` / `withPipelineNote`: the
// person's note goes under what the step hands on, capped at `PIPELINE_NOTE_MAX_CHARS`) and the
// swarm's parking (the Workflow waits for an event under a name that is a function of the visit;
// the run's object is the single writer of the answer). Pure: the spec, the checks, the output.
//
//   { "id": "review", "routes": [{ "label": "approve" }, { "label": "reject" }],
//     "settings": { "human": { "kind": "approval", "prompt": "Publish this draft?",
//                              "timeoutMinutes": 1440, "onTimeout": "reject" } } }
//
// - `kind`: `approval` (Approve / Reject, a note) or `form` (`fields`, then Submit = approve, or
//   Reject).
// - `routes`: optional, only `approve` / `reject`; edges branch on them. A reject with no `reject`
//   route ends the run failed at the step (a retry asks again).
// - `timeoutMinutes` (default 1440, 1 to 43200 = 30 days) and `onTimeout`: `reject` (default),
//   `approve` (a form: its defaults) or `fail` (the run fails at the step; a retry asks again).
import { PIPELINE_NOTE_MAX_CHARS, withPipelineNote } from '@dudko.dev/agent'

export type HumanKind = 'approval' | 'form'
export type HumanDecision = 'approve' | 'reject'
export type HumanOnTimeout = 'reject' | 'approve' | 'fail'
export type HumanFieldType = 'text' | 'textarea' | 'select' | 'checkbox' | 'number'

export interface IHumanField {
  id: string
  label: string
  type: HumanFieldType
  required?: boolean
  options?: string[]
  maxLength?: number
  default?: string | number | boolean
}

export interface IHumanSpec {
  kind: HumanKind
  prompt: string
  fields: IHumanField[]
  timeoutMinutes: number
  onTimeout: HumanOnTimeout
}

export interface IHumanAnswer {
  decision: HumanDecision
  note?: string
  values?: Record<string, string | number | boolean>
}

export const HUMAN_LIMITS = {
  promptChars: 2000,
  fields: 10,
  labelChars: 100,
  options: 20,
  optionChars: 100,
  textChars: 4000,
  defaultTextChars: 500,
  timeoutMinutes: { default: 1440, min: 1, max: 43_200 },
  // What the person is shown of the step's input (the outputs that reached it).
  contextChars: 20_000,
  noteChars: PIPELINE_NOTE_MAX_CHARS,
} as const

const FIELD_ID = /^[a-z][a-z0-9_]{0,31}$/
const TYPES: HumanFieldType[] = ['text', 'textarea', 'select', 'checkbox', 'number']
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** Visible text: control characters (but newlines and tabs) dropped, cut to `max`. */
export const cleanText = (v: string, max: number): string =>
  // eslint-disable-next-line no-control-regex
  v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, max)

/** Whether a node is a human step (`settings.human` present). */
export const isHumanNode = (node: { settings?: Record<string, unknown> }): boolean =>
  isRecord(node.settings) && node.settings.human !== undefined

/** A node's human spec, checked: the spec, or what is wrong with it. */
export const humanSpecOf = (node: {
  id: string
  settings?: Record<string, unknown>
  routes?: { label: string }[]
  tools?: string[]
  mcpServers?: string[]
  skills?: string[]
  secrets?: string[]
}): { spec: IHumanSpec } | { problem: string } => {
  const at = `node "${node.id}"`
  const h = isRecord(node.settings) ? node.settings.human : undefined
  if (!isRecord(h)) return { problem: `${at}: settings.human is an object` }
  const known = new Set(['kind', 'prompt', 'fields', 'timeoutMinutes', 'onTimeout'])
  for (const k of Object.keys(h)) {
    if (!known.has(k))
      return { problem: `${at}: settings.human.${k} is not a field of a human step` }
  }
  if (h.kind !== 'approval' && h.kind !== 'form') {
    return { problem: `${at}: settings.human.kind is "approval" or "form"` }
  }
  if (
    typeof h.prompt !== 'string' ||
    !h.prompt.trim() ||
    h.prompt.length > HUMAN_LIMITS.promptChars
  ) {
    return {
      problem: `${at}: settings.human.prompt is 1 to ${HUMAN_LIMITS.promptChars} characters`,
    }
  }
  const t = h.timeoutMinutes ?? HUMAN_LIMITS.timeoutMinutes.default
  const { min, max } = HUMAN_LIMITS.timeoutMinutes
  if (typeof t !== 'number' || !Number.isInteger(t) || t < min || t > max) {
    return {
      problem: `${at}: settings.human.timeoutMinutes is a whole number from ${min} to ${max}`,
    }
  }
  const onTimeout = h.onTimeout ?? 'reject'
  if (onTimeout !== 'reject' && onTimeout !== 'approve' && onTimeout !== 'fail') {
    return { problem: `${at}: settings.human.onTimeout is "reject", "approve" or "fail"` }
  }
  const fields: IHumanField[] = []
  const rawFields = h.fields ?? []
  if (!Array.isArray(rawFields) || rawFields.length > HUMAN_LIMITS.fields) {
    return { problem: `${at}: settings.human.fields is a list of at most ${HUMAN_LIMITS.fields}` }
  }
  if (h.kind === 'form' && !rawFields.length) {
    return { problem: `${at}: a form has at least one field` }
  }
  if (h.kind === 'approval' && rawFields.length) {
    return { problem: `${at}: an approval has no fields (use kind "form")` }
  }
  const ids = new Set<string>()
  for (const [i, f] of rawFields.entries()) {
    const where = `${at}: settings.human.fields[${i}]`
    if (!isRecord(f)) return { problem: `${where} is an object` }
    if (typeof f.id !== 'string' || !FIELD_ID.test(f.id) || ids.has(f.id)) {
      return { problem: `${where}.id is unique, ^[a-z][a-z0-9_]{0,31}$` }
    }
    ids.add(f.id)
    if (
      typeof f.label !== 'string' ||
      !f.label.trim() ||
      f.label.length > HUMAN_LIMITS.labelChars
    ) {
      return { problem: `${where}.label is 1 to ${HUMAN_LIMITS.labelChars} characters` }
    }
    const type = (f.type ?? 'text') as HumanFieldType
    if (!TYPES.includes(type)) return { problem: `${where}.type is one of ${TYPES.join(', ')}` }
    let options: string[] | undefined
    if (type === 'select') {
      if (
        !Array.isArray(f.options) ||
        !f.options.length ||
        f.options.length > HUMAN_LIMITS.options ||
        f.options.some((o) => typeof o !== 'string' || !o || o.length > HUMAN_LIMITS.optionChars)
      ) {
        return { problem: `${where}.options: 1 to ${HUMAN_LIMITS.options} non-empty strings` }
      }
      options = [...new Set(f.options as string[])]
    } else if (f.options !== undefined) {
      return { problem: `${where}.options belongs to a select` }
    }
    const maxLength = f.maxLength ?? HUMAN_LIMITS.defaultTextChars
    if (
      typeof maxLength !== 'number' ||
      !Number.isInteger(maxLength) ||
      maxLength < 1 ||
      maxLength > HUMAN_LIMITS.textChars
    ) {
      return { problem: `${where}.maxLength is 1 to ${HUMAN_LIMITS.textChars}` }
    }
    const field: IHumanField = {
      id: f.id,
      label: f.label,
      type,
      ...(f.required === true ? { required: true } : {}),
      ...(options ? { options } : {}),
      ...(type === 'text' || type === 'textarea' ? { maxLength } : {}),
    }
    if (f.default !== undefined) {
      const d = valueOf(field, f.default)
      if (!d.ok) return { problem: `${where}.default: ${d.problem}` }
      field.default = d.value
    }
    fields.push(field)
  }
  for (const r of node.routes ?? []) {
    if (r.label !== 'approve' && r.label !== 'reject') {
      return { problem: `${at}: a human step's routes are "approve" and "reject" only` }
    }
  }
  for (const k of ['tools', 'mcpServers', 'skills', 'secrets'] as const) {
    if (node[k]?.length) return { problem: `${at}: a human step runs no agent (no ${k})` }
  }
  return {
    spec: { kind: h.kind, prompt: h.prompt.trim(), fields, timeoutMinutes: t, onTimeout },
  }
}

const valueOf = (
  f: IHumanField,
  v: unknown,
): { ok: true; value: string | number | boolean } | { ok: false; problem: string } => {
  switch (f.type) {
    case 'checkbox':
      return typeof v === 'boolean'
        ? { ok: true, value: v }
        : { ok: false, problem: 'true or false' }
    case 'number':
      return typeof v === 'number' && Number.isFinite(v)
        ? { ok: true, value: v }
        : { ok: false, problem: 'a number' }
    case 'select':
      return typeof v === 'string' && f.options!.includes(v)
        ? { ok: true, value: v }
        : { ok: false, problem: `one of ${f.options!.join(', ')}` }
    default:
      return typeof v === 'string' && v.length <= (f.maxLength ?? HUMAN_LIMITS.defaultTextChars)
        ? { ok: true, value: cleanText(v, f.maxLength ?? HUMAN_LIMITS.defaultTextChars) }
        : { ok: false, problem: `text of at most ${f.maxLength} characters` }
  }
}

/** A person's answer, checked against the step's spec: the answer, or what is wrong with it. */
export const checkHumanAnswer = (
  spec: IHumanSpec,
  body: unknown,
): { ok: true; answer: IHumanAnswer } | { ok: false; problem: string } => {
  if (!isRecord(body)) return { ok: false, problem: 'send { "decision": "approve" | "reject" }' }
  for (const k of Object.keys(body)) {
    if (!['decision', 'note', 'values', 'visit'].includes(k)) {
      return { ok: false, problem: `${k} is not a field of an answer` }
    }
  }
  if (body.decision !== 'approve' && body.decision !== 'reject') {
    return { ok: false, problem: 'decision is "approve" or "reject"' }
  }
  if (
    body.note !== undefined &&
    (typeof body.note !== 'string' || body.note.length > HUMAN_LIMITS.noteChars)
  ) {
    return { ok: false, problem: `note is text of at most ${HUMAN_LIMITS.noteChars} characters` }
  }
  const raw = body.values ?? {}
  if (!isRecord(raw)) return { ok: false, problem: 'values is an object' }
  const values: Record<string, string | number | boolean> = {}
  for (const k of Object.keys(raw)) {
    const f = spec.fields.find((x) => x.id === k)
    if (!f) return { ok: false, problem: `values.${k} is not a field of this step` }
    const v = valueOf(f, raw[k])
    if (!v.ok) return { ok: false, problem: `values.${k}: ${v.problem}` }
    values[k] = v.value
  }
  if (body.decision === 'approve') {
    for (const f of spec.fields) {
      const v = values[f.id]
      if (f.required && (v === undefined || v === '')) {
        return { ok: false, problem: `values.${f.id} is required` }
      }
    }
  }
  const note =
    typeof body.note === 'string' ? cleanText(body.note.trim(), HUMAN_LIMITS.noteChars) : ''
  return {
    ok: true,
    answer: {
      decision: body.decision,
      ...(note ? { note } : {}),
      ...(Object.keys(values).length ? { values } : {}),
    },
  }
}

export type HumanOutcome =
  { kind: 'done'; text: string; route?: string } | { kind: 'fail'; error: string }

/**
 * What the step hands on, from the answer (or the timeout): the input it was shown (what was
 * approved), the decision, the form's values, and the person's note under it (`withPipelineNote`).
 */
export const humanOutcomeOf = (
  spec: IHumanSpec,
  routes: string[],
  context: string,
  answer: IHumanAnswer | undefined,
): HumanOutcome => {
  const timedOut = !answer
  if (timedOut && spec.onTimeout === 'fail') {
    return { kind: 'fail', error: `no answer within ${spec.timeoutMinutes} min` }
  }
  const decision: HumanDecision =
    answer?.decision ?? (spec.onTimeout === 'approve' ? 'approve' : 'reject')
  const values =
    answer?.values ??
    (timedOut
      ? Object.fromEntries(
          spec.fields.filter((f) => f.default !== undefined).map((f) => [f.id, f.default!]),
        )
      : {})
  const head = timedOut
    ? `No answer within ${spec.timeoutMinutes} min: ${decision === 'approve' ? 'approved' : 'rejected'} by the step's rule.`
    : decision === 'approve'
      ? 'A person approved this step.'
      : 'A person rejected this step.'
  const form = spec.fields.length
    ? `\n\nThe form:\n${spec.fields
        .map(
          (f) => `- ${f.label}: ${values[f.id] === undefined ? '(empty)' : String(values[f.id])}`,
        )
        .join('\n')}`
    : ''
  const shown = context.trim() ? `\n\nWhat the person was shown:\n${context}` : ''
  const text = withPipelineNote(`${head}${form}${shown}`, answer?.note)
  if (decision === 'reject' && !routes.includes('reject')) {
    return {
      kind: 'fail',
      error: answer?.note ? `rejected by a person: ${answer.note}` : 'rejected by a person',
    }
  }
  return { kind: 'done', text, ...(routes.includes(decision) ? { route: decision } : {}) }
}

/** The Workflow event an answer (or a cancel) wakes a waiting visit with: a function of the visit. */
export const humanEventOf = (nodeId: string, visit: number): string =>
  `human-${visit}-${nodeId}`.slice(0, 100)
