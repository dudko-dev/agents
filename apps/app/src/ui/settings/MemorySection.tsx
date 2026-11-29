import { useEffect, useId, useState, type FormEvent } from 'react'
import { formatDateTime } from '../../i18n/format.ts'
import { useI18n } from '../../i18n/react.tsx'
import type { Skill } from '@dudko.dev/agent-web'
import { MEMORY_LIMITS, type Fact } from '../../memory/facts.ts'
import { KNOWLEDGE_LIMITS } from '../../knowledge/limits.ts'
import { getLessonsStore, useLessons } from '../../memory/lesson-store.ts'
import { LESSON_LIMITS, lessonSources } from '../../memory/lessons.ts'
import { getFactsStore, useFacts, type FactResult } from '../../memory/store.ts'
import { Dialog } from '../Dialog.tsx'
import { memoryProblem } from './memory-text.ts'
import { Switch } from './Switch.tsx'

const store = () => getFactsStore()
const lessonStore = () => getLessonsStore()

/** A problem of a change, in the catalog's words (undefined: it went through). */
const useProblem = () => {
  const { t } = useI18n()
  return (result: FactResult | undefined): string | undefined => {
    if (!result) return t('mem.err.failed')
    if (result.ok) return undefined
    const said = memoryProblem(result.problem)
    return t(said.key, said.params)
  }
}

/** One note: its text, who wrote it and when, Edit (in place) and Delete. */
const FactRow = ({ fact }: { fact: Fact }) => {
  const { t, locale } = useI18n()
  const id = useId()
  const problemOf = useProblem()
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | undefined>()
  const when = formatDateTime(locale, fact.edited ?? fact.at)
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const text = (event.currentTarget.elements.namedItem('fact') as HTMLTextAreaElement).value
    setBusy(true)
    const result = await store()
      .update(fact.id, text)
      .catch(() => undefined)
    setBusy(false)
    const said = problemOf(result)
    setProblem(said)
    if (!said) setEditing(false)
  }
  return (
    <li className="card prow fact" data-fact={fact.id}>
      {editing ? (
        <form className="fields" onSubmit={(e) => void save(e)}>
          <label className="field__label" htmlFor={`${id}-text`}>
            {t('mem.editLabel')}
          </label>
          <textarea
            id={`${id}-text`}
            name="fact"
            className="input"
            rows={2}
            maxLength={MEMORY_LIMITS.maxChars * 2}
            defaultValue={fact.text}
            autoFocus
            aria-invalid={problem ? true : undefined}
          />
          {problem && (
            <p className="error" role="alert">
              {problem}
            </p>
          )}
          <div className="prow__actions">
            <button type="submit" className="btn btn--small btn--primary" disabled={busy}>
              {t('mem.save')}
            </button>
            <button
              type="button"
              className="btn btn--small"
              disabled={busy}
              onClick={() => {
                setProblem(undefined)
                setEditing(false)
              }}
            >
              {t('common.cancel')}
            </button>
          </div>
        </form>
      ) : (
        <>
          {/* What the assistant or the person wrote: text, never markup. */}
          <p className="fact__text">{fact.text}</p>
          <p className="muted small">
            {t(fact.by === 'person' ? 'mem.byYou' : 'mem.byAssistant', { date: when })}
          </p>
          <div className="prow__actions">
            <button
              type="button"
              className="btn btn--small"
              aria-label={`${t('mem.edit')}: ${fact.text}`}
              onClick={() => setEditing(true)}
            >
              {t('mem.edit')}
            </button>
            <button
              type="button"
              className="btn btn--small btn--danger"
              aria-label={`${t('awr.delete')}: ${fact.text}`}
              onClick={() => void store().remove(fact.id)}
            >
              {t('awr.delete')}
            </button>
          </div>
        </>
      )}
    </li>
  )
}

/**
 * One lesson: its name, when it applies, its revision and date, where it came from; Open shows
 * its steps (as text: nothing of a lesson is drawn as markup or run), Delete forgets it.
 */
const LessonRow = ({ lesson }: { lesson: Skill }) => {
  const { t, locale } = useI18n()
  const [open, setOpen] = useState(false)
  const [problem, setProblem] = useState<string | undefined>()
  const revision = lesson.origin?.revision ?? 1
  const at = lesson.origin?.at ?? 0
  const when = at > 0 ? formatDateTime(locale, at) : ''
  const sources = lessonSources(lesson)
  return (
    <li className="card prow lesson" data-lesson={lesson.name}>
      <div className="prow__head">
        <span className="prow__name mono">{lesson.name}</span>
      </div>
      {/* What the assistant wrote: text, never markup. */}
      <p className="lesson__when">{lesson.description}</p>
      <p className="muted small">
        {revision > 1
          ? t('mem.lessonRevised', { revision, date: when })
          : t('mem.lessonBy', { date: when })}
      </p>
      {sources.length > 0 && (
        <p className="hint wrap">{t('mem.lessonFrom', { sources: sources.join(', ') })}</p>
      )}
      <div className="prow__actions">
        <button
          type="button"
          className="btn btn--small"
          aria-expanded={open}
          aria-label={`${open ? t('key.hide') : t('sk.view')}: ${lesson.name}`}
          onClick={() => setOpen(!open)}
        >
          {open ? t('key.hide') : t('sk.view')}
        </button>
        <button
          type="button"
          className="btn btn--small btn--danger"
          aria-label={`${t('awr.delete')}: ${lesson.name}`}
          onClick={() => {
            setProblem(undefined)
            void lessonStore()
              .remove(lesson.name)
              .catch(() => setProblem(t('mem.err.failed')))
          }}
        >
          {t('awr.delete')}
        </button>
      </div>
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
      {open && <pre className="skill-view__text">{lesson.content}</pre>}
    </li>
  )
}

/**
 * "Tell the assistant something to remember": a note of the person's own, at the bottom and
 * behind a button - the memory is the assistant's to write, this is the exception. A button that
 * opens the form (not a link: nothing is navigated to), so the section reads as what the
 * assistant keeps, not as a form to fill in. Every note goes through the store's checks.
 */
const AddNote = ({ full }: { full: boolean }) => {
  const { t } = useI18n()
  const id = useId()
  const problemOf = useProblem()
  const [open, setOpen] = useState(false)
  const [problem, setProblem] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)

  const add = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const input = form.elements.namedItem('fact') as HTMLInputElement
    const text = input.value
    setBusy(true)
    const result = await store()
      .add(text, 'person')
      .catch(() => undefined)
    setBusy(false)
    const said = problemOf(result)
    setProblem(said)
    // What was typed while this one was saved is the next note: cleared only if it is this one.
    if (!said && input.value === text) input.value = ''
  }

  return (
    <div className="fields memory-tell">
      <div className="prow__actions">
        <button
          type="button"
          className="btn btn--small btn--ghost"
          aria-expanded={open}
          aria-controls={`${id}-form`}
          onClick={() => {
            setProblem(undefined)
            setOpen(!open)
          }}
          data-testid="memory-tell"
        >
          {t('mem.addOpen')}
        </button>
      </div>
      {open && (
        <form id={`${id}-form`} className="fields" onSubmit={(e) => void add(e)}>
          <label className="field__label" htmlFor={`${id}-add`}>
            {t('mem.addLabel')}
          </label>
          <div className="field__row memory-add">
            <input
              id={`${id}-add`}
              name="fact"
              className="input"
              autoComplete="off"
              autoFocus
              maxLength={MEMORY_LIMITS.maxChars * 2}
              disabled={full}
              aria-invalid={problem ? true : undefined}
              onInput={() => setProblem(undefined)}
            />
            <button type="submit" className="btn btn--primary" disabled={busy || full}>
              {t('mem.add')}
            </button>
          </div>
          <p className="hint">{t('mem.addHint', { max: MEMORY_LIMITS.maxChars })}</p>
          {problem && (
            <p className="error" role="alert">
              {problem}
            </p>
          )}
        </form>
      )}
    </div>
  )
}

/**
 * The memory's index: search over the person's files and chats, under the notes and lessons -
 * what is searched, that the index is on this device only and free, and the switch (on by
 * default). Off: no search tools, and the index is deleted (`knowledge/drop.ts`, by the app's
 * setter).
 */
const LocalSearch = ({
  enabled,
  onEnabled,
}: {
  enabled: boolean
  onEnabled: (on: boolean) => void
}) => {
  const { t } = useI18n()
  return (
    <section
      className="settings__section"
      aria-labelledby="set-local-search"
      data-testid="local-search"
    >
      <h2 id="set-local-search" className="section-title">
        {t('ks.title')}
      </h2>
      <p className="muted">{t('ks.lead', { max: KNOWLEDGE_LIMITS.maxFileBytes / 1024 / 1024 })}</p>
      <p className="muted">{t('ks.scans')}</p>
      <div className="fields">
        <div className="across__row">
          <span className="across__name">{t('ks.on')}</span>
          <Switch checked={enabled} label={t('ks.on')} onChange={onEnabled} />
        </div>
        {!enabled && (
          <p className="note" data-testid="local-search-off">
            {t('ks.off')}
          </p>
        )}
      </div>
    </section>
  )
}

/**
 * Settings → Memory: the assistant's own memory on this device - what it is and what goes to the
 * model, the switch (on by default: "Remember between chats", notes and lessons together), what
 * it remembers (its notes, newest first, each edited or deleted here), what it has learned (its
 * lessons, each opened or deleted), "Forget everything" (both), and - at the bottom, behind a
 * button - a note of the person's own; then its index of the files and chats. Every change goes
 * through the stores' checks and is seen in the other tabs. A lazy chunk: it brings the core's
 * credential scan and token estimate.
 */
export default function MemorySection({
  enabled,
  onEnabled,
  localSearch,
  onLocalSearch,
}: {
  enabled: boolean
  onEnabled: (on: boolean) => void
  localSearch: boolean
  onLocalSearch: (on: boolean) => void
}) {
  const { t } = useI18n()
  const memory = store()
  const notebook = lessonStore()
  const { facts, loaded } = useFacts(memory)
  const learned = useLessons(notebook)
  useEffect(() => void memory.load().catch(() => {}), [memory])
  useEffect(() => void notebook.load().catch(() => {}), [notebook])
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(false)
  const full = facts.length >= MEMORY_LIMITS.maxFacts
  const lessons = learned.lessons

  return (
    <>
      <section className="settings__section" aria-labelledby="set-memory" data-testid="memory">
        <h2 id="set-memory" className="section-title">
          {t('mem.title')}
        </h2>
        <p className="muted">{t('mem.lead')}</p>
        <div className="fields">
          <div className="across__row">
            <span className="across__name">{t('mem.on')}</span>
            <Switch checked={enabled} label={t('mem.on')} onChange={onEnabled} />
          </div>
          {!enabled && (
            <p className="note" data-testid="memory-off">
              {t('mem.off')}
            </p>
          )}
        </div>

        <h3 id="set-notes" className="subsection-title">
          {t('mem.notesTitle')}
        </h3>
        <p className="muted small">{t('mem.notesLead')}</p>
        <p className="small muted" data-testid="memory-count">
          {t('mem.count', { count: facts.length, max: MEMORY_LIMITS.maxFacts })}
        </p>
        {full && <p className="note">{t('mem.err.full')}</p>}
        {loaded && facts.length === 0 && <p className="muted">{t('mem.none')}</p>}
        <ul className="prows" role="list" aria-labelledby="set-notes" data-testid="memory-notes">
          {facts.map((fact) => (
            <FactRow key={`${fact.id}:${fact.text}`} fact={fact} />
          ))}
        </ul>

        <h3 id="set-lessons" className="subsection-title">
          {t('mem.lessonsTitle')}
        </h3>
        <p className="muted small">{t('mem.lessonsLead')}</p>
        <p className="small muted" data-testid="lessons-count">
          {t('mem.lessonsCount', { count: lessons.length, max: LESSON_LIMITS.maxLessons })}
        </p>
        {learned.loaded && lessons.length === 0 && <p className="muted">{t('mem.lessonsNone')}</p>}
        <ul
          className="prows"
          role="list"
          aria-labelledby="set-lessons"
          data-testid="memory-lessons"
        >
          {lessons.map((lesson) => (
            <LessonRow
              key={`${lesson.name}:${lesson.origin?.revision ?? 1}:${lesson.origin?.at ?? 0}`}
              lesson={lesson}
            />
          ))}
        </ul>

        <AddNote full={full} />

        {(facts.length > 0 || lessons.length > 0) && (
          <div className="prow__actions">
            <button type="button" className="btn btn--danger" onClick={() => setAsking(true)}>
              {t('mem.forgetAll')}
            </button>
          </div>
        )}
        <p className="hint">{t('mem.data')}</p>
        {asking && (
          <Dialog
            title={t('mem.forgetAll')}
            onClose={() => setAsking(false)}
            busy={busy}
            testId="forget-dialog"
          >
            <p>{t('mem.forgetAllConfirm')}</p>
            <div className="prow__actions dialog__actions">
              <button
                type="button"
                className="btn btn--danger"
                disabled={busy}
                onClick={() => {
                  setBusy(true)
                  void Promise.all([
                    memory.clear().catch(() => 0),
                    notebook.clear().catch(() => 0),
                  ]).finally(() => {
                    setBusy(false)
                    setAsking(false)
                  })
                }}
              >
                {t('mem.forgetAll')}
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => setAsking(false)}
              >
                {t('common.cancel')}
              </button>
            </div>
          </Dialog>
        )}
      </section>
      <LocalSearch enabled={localSearch} onEnabled={onLocalSearch} />
    </>
  )
}
