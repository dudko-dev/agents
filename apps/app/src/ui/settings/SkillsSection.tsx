import '../../zod-config.ts'
import { useEffect, useId, useRef, useState } from 'react'
import type { MessageKey } from '../../i18n/en.ts'
import { useI18n } from '../../i18n/react.tsx'
import { ALL_FEATURES, builtinSkillsFor, type ToolFeatures } from '../../agent/features.ts'
import { BUILTIN_SKILLS } from '../../skills/index.ts'
import {
  SkillImportError,
  readSkillFile,
  type SkillDraft,
  type SkillProblemCode,
} from '../../skills/import.ts'
import { getSkillsStore, useUserSkills, type SaveProblem } from '../../skills/store.ts'
import { Switch } from './Switch.tsx'

const PROBLEM: Record<Exclude<SaveProblem, 'exists'>, MessageKey> = {
  type: 'sk.err.type',
  archive: 'sk.err.archive',
  big: 'sk.err.big',
  'entry-name': 'sk.err.entry',
  link: 'sk.err.entry',
  twice: 'sk.err.entry',
  encrypted: 'sk.err.encrypted',
  method: 'sk.err.method',
  'no-skill': 'sk.err.noSkill',
  frontmatter: 'sk.err.frontmatter',
  'not-text': 'sk.err.frontmatter',
  name: 'sk.err.name',
  description: 'sk.err.description',
  size: 'sk.err.size',
  builtin: 'sk.err.builtin',
  limit: 'sk.err.limit',
}

const skills = () => getSkillsStore(BUILTIN_SKILLS.map((s) => s.name))

/** What is to be added, shown first: a name and a description to confirm, and what is in it. */
const Review = ({ drafts, onDone }: { drafts: SkillDraft[]; onDone: () => void }) => {
  const { t } = useI18n()
  const base = useId()
  const store = skills()
  const [items, setItems] = useState(() => drafts.map((d) => ({ draft: d, replace: false })))
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<Record<number, SaveProblem>>({})
  const edit = (i: number, patch: Partial<SkillDraft>) =>
    setItems((list) =>
      list.map((it, n) => (n === i ? { ...it, draft: { ...it.draft, ...patch } } : it)),
    )
  // A name the person already has (or the same name twice among what is being added): the
  // newcomer replaces it only when that is ticked.
  const taken = items.map(
    (it, i) =>
      items.findIndex((o) => o.draft.name === it.draft.name) !== i ||
      store.problemOf(it.draft) === 'exists',
  )
  const problems = items.map((it, i) =>
    taken[i] && !it.replace ? ('exists' as const) : (failed[i] ?? store.problemOf(it.draft, true)),
  )
  const blocked = problems.some(Boolean)
  const save = async () => {
    setBusy(true)
    const next: Record<number, SaveProblem> = {}
    const left: typeof items = []
    for (const [i, it] of items.entries()) {
      const problem = await store.save(it.draft, { replace: it.replace })
      if (problem) {
        next[left.length] = problem
        left.push(it)
      }
      void i
    }
    setBusy(false)
    if (left.length === 0) return onDone()
    setItems(left)
    setFailed(next)
  }
  return (
    <form
      className="card skill-review"
      aria-labelledby={`${base}-title`}
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <h3 id={`${base}-title`}>{t('sk.reviewTitle')}</h3>
      {items.map((it, i) => {
        const problem = problems[i]
        const d = it.draft
        return (
          <fieldset className="skill-review__item" key={i} data-testid="skill-draft">
            <div className="field">
              <label htmlFor={`${base}-n${i}`}>{t('sk.name')}</label>
              <input
                id={`${base}-n${i}`}
                className="input mono"
                value={d.name}
                autoCapitalize="off"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={problem === 'name' || problem === 'builtin' || undefined}
                onChange={(e) => {
                  setFailed({})
                  edit(i, { name: e.target.value.trim() })
                }}
              />
            </div>
            <div className="field">
              <label htmlFor={`${base}-d${i}`}>{t('sk.description')}</label>
              <textarea
                id={`${base}-d${i}`}
                className="input"
                rows={2}
                value={d.description}
                aria-invalid={problem === 'description' || undefined}
                onChange={(e) => {
                  setFailed({})
                  edit(i, { description: e.target.value })
                }}
              />
            </div>
            {(d.files.length > 0 || d.skipped.length > 0) && (
              <p className="hint">
                {d.files.length > 0 && t('sk.files', { count: d.files.length })}
                {d.files.length > 0 && d.skipped.length > 0 && ' · '}
                {d.skipped.length > 0 && t('sk.skipped', { count: d.skipped.length })}
              </p>
            )}
            {taken[i] && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={it.replace}
                  onChange={(e) =>
                    setItems((list) =>
                      list.map((o, n) => (n === i ? { ...o, replace: e.target.checked } : o)),
                    )
                  }
                />
                <span>{t('sk.replace')}</span>
              </label>
            )}
            {problem && problem !== 'exists' && (
              <p className="error" role="alert">
                {t(PROBLEM[problem])}
              </p>
            )}
          </fieldset>
        )
      })}
      <div className="prow__actions">
        <button type="submit" className="btn btn--primary" disabled={busy || blocked}>
          {t('sk.save')}
        </button>
        <button type="button" className="btn" onClick={onDone} disabled={busy}>
          {t('common.cancel')}
        </button>
      </div>
    </form>
  )
}

/**
 * Settings → Skills: the built-in skills (read-only; each can be switched off), the person's own
 * (add from a `.md`, a `.zip` or a `.skill`; view; switch off; delete). A lazy chunk: it brings
 * the core's skill parser and the archive reader, which the first screen does not need.
 */
export default function SkillsSection({
  off,
  onOff,
  features = ALL_FEATURES,
}: {
  /** The skills switched off, by name (Settings keeps them). */
  off: string[]
  onOff: (names: string[]) => void
  /** The tools switched on (App and data → Tools): a built-in skill of one that is off is not listed. */
  features?: ToolFeatures
}) {
  const { t } = useI18n()
  const store = skills()
  const own = useUserSkills(store)
  useEffect(() => void store.load().catch(() => {}), [store])
  const input = useRef<HTMLInputElement>(null)
  const [drafts, setDrafts] = useState<SkillDraft[] | undefined>()
  const [reading, setReading] = useState(false)
  const [problem, setProblem] = useState<{ code: SkillProblemCode; subject?: string } | undefined>()
  const [open, setOpen] = useState<string | undefined>()

  const toggle = (name: string, on: boolean) =>
    onOff(on ? off.filter((n) => n !== name) : [...off.filter((n) => n !== name), name])

  const choose = async (file: File | undefined) => {
    if (!file) return
    setProblem(undefined)
    setReading(true)
    try {
      setDrafts(await readSkillFile(file.name, new Uint8Array(await file.arrayBuffer())))
    } catch (err) {
      setProblem(
        err instanceof SkillImportError
          ? { code: err.code, subject: err.subject }
          : { code: 'archive' },
      )
    } finally {
      setReading(false)
      if (input.current) input.current.value = ''
    }
  }

  return (
    <section className="settings__section" aria-labelledby="set-skills">
      <h2 id="set-skills" className="section-title">
        {t('sk.title')}
      </h2>
      <p className="muted">{t('sk.lead')}</p>
      <p className="note">{t('sk.dataNote')}</p>

      <h3 className="subsection-title">{t('sk.yours')}</h3>
      {own.loaded && own.skills.length === 0 && !drafts && <p className="muted">{t('sk.none')}</p>}
      <ul className="prows" role="list">
        {own.skills.map((s) => (
          <li className="card prow" key={s.name} data-skill={s.name}>
            <div className="prow__head">
              <span className="prow__name mono">{s.name}</span>
              <Switch
                checked={!off.includes(s.name)}
                label={t('sk.use', { name: s.name })}
                onChange={(on) => toggle(s.name, on)}
              />
            </div>
            <p className="muted small">{s.description}</p>
            {s.files.length > 0 && (
              <p className="hint">{t('sk.files', { count: s.files.length })}</p>
            )}
            <div className="prow__actions">
              <button
                type="button"
                className="btn btn--small"
                aria-expanded={open === s.name}
                onClick={() => setOpen(open === s.name ? undefined : s.name)}
              >
                {open === s.name ? t('key.hide') : t('sk.view')}
              </button>
              <button
                type="button"
                className="btn btn--small btn--danger"
                onClick={() => {
                  if (!window.confirm(t('sk.deleteConfirm', { name: s.name }))) return
                  void store.remove(s.name)
                  onOff(off.filter((n) => n !== s.name))
                }}
              >
                {t('sk.delete')}
              </button>
            </div>
            {open === s.name && (
              <div className="skill-view">
                {/* Text, as text: nothing of a skill is drawn as markup or run. */}
                <pre className="skill-view__text">{s.content}</pre>
                {s.files.length > 0 && (
                  <ul className="skill-view__files" role="list">
                    {s.files.map((f) => (
                      <li key={f.path} className="mono small">
                        {f.path}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>

      {drafts ? (
        <Review drafts={drafts} onDone={() => setDrafts(undefined)} />
      ) : (
        <div className="fields">
          <input
            ref={input}
            type="file"
            hidden
            accept=".md,.markdown,.zip,.skill"
            data-testid="skill-file"
            onChange={(e) => void choose(e.target.files?.[0])}
          />
          <div className="prow__actions">
            <button
              type="button"
              className="btn"
              disabled={reading}
              onClick={() => input.current?.click()}
            >
              {reading ? t('key.checking') : t('sk.add')}
            </button>
          </div>
          <p className="hint">{t('sk.addHint')}</p>
          {problem && (
            <p className="error" role="alert">
              {t(PROBLEM[problem.code])}
              {problem.subject ? ` (${problem.subject})` : ''}
            </p>
          )}
        </div>
      )}

      <h3 className="subsection-title">{t('sk.builtin')}</h3>
      <ul className="prows" role="list">
        {builtinSkillsFor(BUILTIN_SKILLS, features).map((s) => (
          <li className="card prow" key={s.name} data-skill={s.name}>
            <div className="prow__head">
              <span className="prow__name mono">{s.name}</span>
              <Switch
                checked={!off.includes(s.name)}
                label={t('sk.use', { name: s.name })}
                onChange={(on) => toggle(s.name, on)}
              />
            </div>
            <p className="muted small">{s.description}</p>
          </li>
        ))}
      </ul>
    </section>
  )
}
