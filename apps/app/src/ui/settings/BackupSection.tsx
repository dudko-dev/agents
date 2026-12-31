import '../../zod-config.ts'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import {
  appBackupSource,
  appRestoreTarget,
  readLastBackup,
  writeLastBackup,
} from '../../backup/app-io.ts'
import {
  FLUTTER_BACKUP_FORMAT,
  checkFlutterKeys,
  type FlutterLeftOut,
} from '../../backup/flutter.ts'
import { decryptKeys, KeysError, PASSPHRASE_MIN, passphraseStrength } from '../../backup/keys.ts'
import {
  checkBackupSize,
  checkKeys,
  openBackup,
  type CheckedKeys,
  type OpenedBackup,
} from '../../backup/read.ts'
import { restoreBackup, type RestoreChoice, type RestoreResult } from '../../backup/restore.ts'
import { BackupError, makeBackup } from '../../backup/write.ts'
import { megabytes } from '../../files/limits.ts'
import { getWorkspace } from '../../files/workspace.ts'
import { ZIP_LIMITS } from '../../files/zip.ts'
import type { MessageKey } from '../../i18n/en.ts'
import { formatBytes, formatDateTime } from '../../i18n/format.ts'
import { useI18n } from '../../i18n/react.tsx'
import { BUILTIN_SKILLS } from '../../skills/index.ts'
import { getSkillsStore } from '../../skills/store.ts'
import { saveHeldChats, setAsideForRestore } from '../../state/unsaved-chats.ts'
import { stopForRestore } from '../../state/other-tabs.ts'
import { askToEnd, endWork, saveWork } from '../../state/work.ts'
import { tellOtherTabs } from '../../storage.ts'
import { Dialog } from '../Dialog.tsx'
import { RevealButton } from '../KeyForm.tsx'

/** The build that makes a backup (its manifest says it): the commit, put in by `vite.config.ts`. */
declare const __APP_VERSION__: string
const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev'

const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/** Hand the file to the browser as a download (in an iPhone's app: Save to Files). */
const download = (parts: Uint8Array[], name: string) => {
  const url = URL.createObjectURL(new Blob(parts as BlobPart[], { type: 'application/zip' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** A password field with its eye. Uncontrolled: what is typed lives in the field only. */
const SecretField = ({
  label,
  name,
  onInput,
  autoComplete,
}: {
  label: string
  name: string
  onInput?: () => void
  autoComplete: 'new-password' | 'current-password'
}) => {
  const id = useId()
  const [shown, setShown] = useState(false)
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="field__row">
        <input
          id={id}
          name={name}
          className="input"
          type={shown ? 'text' : 'password'}
          autoComplete={autoComplete}
          autoCapitalize="off"
          spellCheck={false}
          defaultValue=""
          onInput={onInput}
        />
        <RevealButton shown={shown} onToggle={() => setShown((s) => !s)} />
      </div>
    </div>
  )
}

const valueOf = (form: HTMLFormElement, name: string): string =>
  (form.elements.namedItem(name) as HTMLInputElement | null)?.value ?? ''

/**
 * "Back up": one file to download. The files are in unless "Include files" is unticked; the keys
 * only with a passphrase, typed twice. The passphrase is in its fields and nowhere else - read
 * from them at the moment the file is made, handed to the encryption, and the fields cleared;
 * React holds only whether something was typed and how strong it is.
 */
export const BackupDialog = ({
  onClose,
  onSaved,
}: {
  onClose: () => void
  onSaved: () => void
}) => {
  const { t, locale } = useI18n()
  const form = useRef<HTMLFormElement>(null)
  const [files, setFiles] = useState<{ count: number; bytes: number } | undefined>()
  const [typed, setTyped] = useState(false)
  const [strength, setStrength] = useState<'weak' | 'fair' | 'strong' | undefined>()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | undefined>()
  const [saved, setSaved] = useState<string | undefined>()
  const [leftOut, setLeftOut] = useState<string[]>([])

  useEffect(() => {
    let active = true
    void getWorkspace()
      .list()
      .then(
        (list) =>
          active && setFiles({ count: list.length, bytes: list.reduce((n, f) => n + f.size, 0) }),
        () => active && setFiles({ count: 0, bytes: 0 }),
      )
    return () => {
      active = false
    }
  }, [])

  const look = () => {
    if (!form.current) return
    const first = valueOf(form.current, 'passphrase')
    const again = valueOf(form.current, 'passphrase-again')
    setTyped(first.length > 0 || again.length > 0)
    setStrength(first ? passphraseStrength(first) : undefined)
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const el = event.currentTarget
    setProblem(undefined)
    setSaved(undefined)
    setLeftOut([])
    const passphrase = valueOf(el, 'passphrase')
    if (passphrase || valueOf(el, 'passphrase-again')) {
      if ([...passphrase].length < PASSPHRASE_MIN)
        return setProblem(t('bk.err.short', { min: PASSPHRASE_MIN }))
      if (passphrase !== valueOf(el, 'passphrase-again')) return setProblem(t('bk.err.mismatch'))
    }
    const includeFiles = (el.elements.namedItem('include-files') as HTMLInputElement).checked
    setBusy(true)
    try {
      // What is being answered goes into the backup as far as it has come.
      await saveWork()
      const made = await makeBackup(appBackupSource(), {
        includeFiles,
        appVersion: APP_VERSION,
        pause,
        ...(passphrase ? { passphrase } : {}),
      })
      download(made.parts, made.name)
      writeLastBackup(Date.now())
      // The passphrase leaves its fields too.
      el.reset()
      look()
      setSaved(t('bk.saved', { name: made.name }))
      setLeftOut(made.leftOut.map((l) => l.name))
      onSaved()
    } catch (err) {
      setProblem(
        err instanceof BackupError && err.code === 'files-too-large'
          ? t('bk.err.files', { mb: megabytes(ZIP_LIMITS.maxTotalBytes) })
          : t('bk.err.failed'),
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog title={t('bk.backUp')} onClose={onClose} busy={busy} testId="backup-dialog">
      <form ref={form} className="keyform" noValidate onSubmit={(e) => void submit(e)}>
        <p className="muted">{t('bk.lead')}</p>
        <label className="check">
          <input type="checkbox" name="include-files" defaultChecked />
          <span>{t('bk.includeFiles')}</span>
        </label>
        {files && files.count > 0 && (
          <p className="hint">
            {t('bk.filesCount', { count: files.count, size: formatBytes(locale, files.bytes) })}
          </p>
        )}
        <fieldset className="field choice">
          <legend>{t('bk.passphraseTitle')}</legend>
          <div className="fields">
            <SecretField
              label={t('bk.passphrase')}
              name="passphrase"
              autoComplete="new-password"
              onInput={look}
            />
            <SecretField
              label={t('bk.passphraseAgain')}
              name="passphrase-again"
              autoComplete="new-password"
              onInput={look}
            />
            <p className="hint">{t('bk.passphraseHint', { min: PASSPHRASE_MIN })}</p>
            {strength && (
              <p className={`strength strength--${strength}`} data-strength={strength}>
                {t(`bk.strength.${strength}`)}
              </p>
            )}
          </div>
        </fieldset>
        <p className="note" data-testid="backup-keys-note">
          {typed ? t('bk.withKeys') : t('bk.noKeys')}
        </p>
        <p className="hint">{t('bk.oauthNote')}</p>
        {problem && (
          <p className="error" role="alert">
            {problem}
          </p>
        )}
        {saved && (
          <p className="ok" role="status">
            {saved}
          </p>
        )}
        {leftOut.length > 0 && (
          <p className="error" role="alert" data-testid="backup-left-out">
            {t('bk.leftOut', {
              count: leftOut.length,
              names: `${leftOut.slice(0, 10).join(', ')}${leftOut.length > 10 ? ', …' : ''}`,
            })}
          </p>
        )}
        <div className="prow__actions dialog__actions">
          <button type="submit" className="btn btn--primary" disabled={busy} aria-busy={busy}>
            {busy ? t('common.working') : t('bk.download')}
          </button>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            {saved ? t('common.close') : t('common.cancel')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

type PartChoice = Omit<RestoreChoice, 'keys' | 'replaceSkills'>
const CHOOSABLE: (keyof PartChoice)[] = [
  'chats',
  'facts',
  'lessons',
  'files',
  'skills',
  'mcp',
  'models',
  'settings',
]

const OPEN_PROBLEM: Record<BackupError['code'], MessageKey> = {
  'not-backup': 'bk.err.notBackup',
  damaged: 'bk.err.damaged',
  'too-large': 'bk.err.tooLarge',
  'files-too-large': 'bk.err.tooLarge',
  newer: 'bk.err.newer',
  failed: 'bk.err.damaged',
}

const COUNTED = {
  chats: 'bk.part.chats',
  facts: 'bk.part.memory',
  lessons: 'bk.part.lessons',
  skills: 'bk.part.skills',
  mcp: 'bk.part.mcp',
  models: 'bk.part.models',
} as const

/**
 * What the summary says of a part: its line, whether it can be restored, and how many of its
 * things a restore leaves out.
 */
const partLine = (
  opened: OpenedBackup,
  part: keyof PartChoice,
  t: ReturnType<typeof useI18n>['t'],
  locale: string,
): { label: string; ok: boolean; left?: number } | undefined => {
  const p = opened[part]
  if (!p) return undefined
  if (part === 'settings') return { label: t('bk.part.settingsOver'), ok: p.ok }
  // A part that failed its checks is counted as the manifest says (nothing of it is used).
  const count = p.ok ? (p.value as unknown[]).length : (opened.manifest.contents[part] ?? 0)
  const left = p.ok ? (p.left ?? 0) : 0
  // Nothing of a kind in the backup: no line for it.
  if (p.ok && count === 0 && !left) return undefined
  const more = left ? { left } : {}
  if (part === 'files') {
    const files = opened.files?.ok ? opened.files.value : []
    const size = formatBytes(
      locale,
      files.reduce((n, f) => n + f.size, 0),
    )
    return { label: t('bk.filesCount', { count, size }), ok: p.ok, ...more }
  }
  return { label: t(COUNTED[part], { count }), ok: p.ok, ...more }
}

/** The result of a restore, one line per part. */
/** What of a Flutter backup does not come back here, each said in words (`flutter.ts`). */
const FLUTTER_LEFT_OUT: Record<FlutterLeftOut, MessageKey> = {
  chatSource: 'bk.fl.chatSource',
  skillBuiltin: 'bk.fl.skillBuiltin',
  sse: 'bk.fl.sse',
  deviceChat: 'bk.fl.deviceChat',
  backend: 'bk.fl.backend',
  look: 'bk.fl.look',
  server: 'bk.fl.server',
  serverInsecure: 'err.localUrlInsecure',
  serverInvalid: 'err.localUrlInvalid',
  gateway: 'bk.fl.gateway',
  settings: 'bk.fl.settings',
}

const resultLines = (
  result: RestoreResult,
  opened: OpenedBackup,
  keys: boolean,
  t: ReturnType<typeof useI18n>['t'],
  locale: string,
  keysLeft = 0,
): { text: string; ok: boolean }[] => {
  const lines: { text: string; ok: boolean }[] = []
  const failed = (part: keyof PartChoice) => {
    const line = partLine(opened, part, t, locale)
    lines.push({ text: `${line?.label ?? ''} - ${t('bk.err.write')}`, ok: false })
  }
  const r = result
  const said = (
    outcome: { ok: boolean } | undefined,
    part: keyof PartChoice,
    text: () => string,
  ) => {
    // A part with nothing in it (no line in the summary) has nothing to say either.
    const line = partLine(opened, part, t, locale)
    if (!outcome || !line) return
    if (outcome.ok) lines.push({ text: text(), ok: true })
    else failed(part)
    if (line.left)
      lines.push({ text: `${line.label} - ${t('bk.unread', { count: line.left })}`, ok: false })
  }
  said(r.chats, 'chats', () => (r.chats?.ok ? t('bk.res.chats', r.chats.counts) : ''))
  said(r.files, 'files', () => (r.files?.ok ? t('bk.res.files', r.files.counts) : ''))
  said(r.skills, 'skills', () => (r.skills?.ok ? t('bk.res.skills', r.skills.counts) : ''))
  said(r.mcp, 'mcp', () => (r.mcp?.ok ? t('bk.res.mcp', r.mcp.counts) : ''))
  said(r.facts, 'facts', () => (r.facts?.ok ? t('bk.res.memory', r.facts.counts) : ''))
  if (r.facts?.ok && r.facts.counts.full > 0)
    lines.push({ text: t('bk.res.memoryFull', { count: r.facts.counts.full }), ok: false })
  said(r.lessons, 'lessons', () => (r.lessons?.ok ? t('bk.res.lessons', r.lessons.counts) : ''))
  if (r.lessons?.ok && r.lessons.counts.full > 0)
    lines.push({ text: t('bk.res.lessonsFull', { count: r.lessons.counts.full }), ok: false })
  if (r.mcp?.ok && r.mcp.counts.allowed > 0)
    lines.push({ text: t('bk.res.mcpAllow', { count: r.mcp.counts.allowed }), ok: true })
  if (r.mcp?.ok && r.mcp.counts.signIn > 0) lines.push({ text: t('bk.res.signIn'), ok: true })
  if (r.mcp?.ok && r.mcp.counts.noHeaders > 0) lines.push({ text: t('bk.res.noHeaders'), ok: true })
  said(r.models, 'models', () => t('bk.res.models'))
  said(r.settings, 'settings', () => t('bk.res.settings'))
  if (r.keys) {
    if (r.keys.ok) lines.push({ text: t('bk.res.keys', r.keys.counts), ok: true })
    else lines.push({ text: `${t('bk.keysInside')} - ${t('bk.err.write')}`, ok: false })
  } else if (!keys) lines.push({ text: t('bk.res.noKeys'), ok: true })
  if (keysLeft > 0) lines.push({ text: t('bk.fl.keysLeft', { count: keysLeft }), ok: true })
  return lines
}

type RestoreView =
  | { at: 'pick'; reading: boolean; problem?: MessageKey }
  | { at: 'summary'; busy: boolean; problem?: MessageKey }
  | { at: 'done'; result: RestoreResult; keys: boolean; keysLeft: number }

/**
 * "Restore from a backup": the person picks the file; it is read and checked whole (`read.ts`),
 * and what is in it is shown - when it was made, each part with its count (a part that failed
 * its checks is said, and left out), whether keys are inside - before anything is written. The
 * keys need the backup's passphrase: a wrong one is refused and NOTHING is written. Then the app
 * restarts, to read everything it now has.
 */
export const RestoreDialog = ({ onClose }: { onClose: () => void }) => {
  const { t, locale } = useI18n()
  const input = useRef<HTMLInputElement>(null)
  const form = useRef<HTMLFormElement>(null)
  // The checked backup: outside React's state (it holds the archive's bytes).
  const opened = useRef<OpenedBackup | undefined>(undefined)
  const [view, setView] = useState<RestoreView>({ at: 'pick', reading: false })
  const [chosen, setChosen] = useState<PartChoice>({
    chats: true,
    files: true,
    skills: true,
    mcp: true,
    facts: true,
    lessons: true,
    models: true,
    settings: true,
  })
  const [clashes, setClashes] = useState<string[]>([])
  const [replaceSkills, setReplaceSkills] = useState(false)

  const choose = async (file: File | undefined) => {
    if (!file) return
    setView({ at: 'pick', reading: true })
    try {
      checkBackupSize(file.size)
      const backup = await openBackup(new Uint8Array(await file.arrayBuffer()), {
        builtinSkills: BUILTIN_SKILLS.map((s) => s.name),
      })
      opened.current = backup
      const store = getSkillsStore(BUILTIN_SKILLS.map((s) => s.name))
      await store.load().catch(() => {})
      const mine = new Set(store.getSnapshot().skills.map((s) => s.name))
      setClashes(
        backup.skills?.ok ? backup.skills.value.map((s) => s.name).filter((n) => mine.has(n)) : [],
      )
      setChosen(
        (c) =>
          Object.fromEntries(
            CHOOSABLE.map((p) => [p, c[p] && Boolean(backup[p]?.ok)]),
          ) as PartChoice,
      )
      setView({ at: 'summary', busy: false })
    } catch (err) {
      setView({
        at: 'pick',
        reading: false,
        problem: err instanceof BackupError ? OPEN_PROBLEM[err.code] : 'bk.err.damaged',
      })
    } finally {
      if (input.current) input.current.value = ''
    }
  }

  const restore = async (withKeys: boolean) => {
    const backup = opened.current
    if (!backup || !form.current) return
    const field = form.current.elements.namedItem('backup-passphrase') as HTMLInputElement | null
    setView({ at: 'summary', busy: true })
    let keys: CheckedKeys | undefined
    let keysLeft = 0
    if (withKeys && backup.keys?.ok) {
      const passphrase = field?.value ?? ''
      if (!passphrase)
        return setView({ at: 'summary', busy: false, problem: 'bk.err.needPassphrase' })
      try {
        // A Flutter backup's keys are bound to ITS format, and mapped to this app's before the
        // same check (`checkFlutterKeys`).
        const flutter = backup.flutter
        const plain = await decryptKeys(
          backup.keys.value,
          passphrase,
          backup.manifest.id,
          flutter ? FLUTTER_BACKUP_FORMAT : undefined,
        )
        const servers = chosen.mcp && backup.mcp?.ok ? backup.mcp.value : []
        // A site's values are checked against the backup's own list of sites, and go only to a
        // site this device has once the settings are written (`restoreKeys`).
        const sites = backup.settings?.ok ? (backup.settings.value.siteKeys ?? []) : []
        const opened = {
          ...plain,
          ...(servers.length ? {} : { mcpHeaders: {} }),
          ...(sites.length ? {} : { siteHeaders: {} }),
        }
        if (flutter) {
          const mapped = checkFlutterKeys(opened, servers, flutter, sites)
          keys = mapped.keys
          keysLeft = mapped.leftOut
        } else keys = checkKeys(opened, servers, sites)
      } catch (err) {
        return setView({
          at: 'summary',
          busy: false,
          problem:
            err instanceof KeysError && err.code === 'passphrase'
              ? 'bk.err.passphrase'
              : 'bk.err.damaged',
        })
      }
    }
    // The restore writes over what the answers being written go into: they stop first, asked, and
    // are saved, so that the restore merges what was written.
    if (!askToEnd(undefined, t('chats.stops'))) return setView({ at: 'summary', busy: false })
    // (No new run until the restore is over, and none after it: the page starts again.)
    const result = await endWork(async () => {
      if (field) field.value = ''
      // What this window could not save waits while the chats are written, and comes back after.
      const giveBack = chosen.chats ? setAsideForRestore() : undefined
      let written: RestoreResult
      try {
        written = await restoreBackup(
          backup,
          { ...chosen, replaceSkills, ...(keys ? { keys } : {}) },
          appRestoreTarget(),
        )
      } finally {
        giveBack?.()
      }
      stopForRestore()
      return written
    })
    // Every other tab of the app holds what it read before: told, it starts again (this one does
    // when the dialog closes) - so none writes its older copy over what was restored.
    tellOtherTabs('restored')
    setView({ at: 'done', result, keys: Boolean(keys), keysLeft })
  }

  // After a restore the page holds what it read before: it starts again. A chat that could not be
  // saved is tried once more first; should it still fail, the browser asks before the reload.
  const restart = () =>
    void saveHeldChats({ voiceMessage: t('chat.voiceMessage') }).then(() =>
      window.location.reload(),
    )
  const backup = opened.current
  const busy = (view.at === 'pick' && view.reading) || (view.at === 'summary' && view.busy)

  return (
    <Dialog
      title={t('bk.restore')}
      onClose={view.at === 'done' ? restart : onClose}
      busy={busy}
      testId="restore-dialog"
    >
      {view.at === 'pick' && (
        <div className="keyform">
          <p className="muted">{t('bk.restoreLead')}</p>
          <input
            ref={input}
            type="file"
            hidden
            accept=".zip,application/zip"
            data-testid="restore-file"
            onChange={(e) => void choose(e.target.files?.[0])}
          />
          {view.problem && (
            <p className="error" role="alert">
              {t(view.problem)}
            </p>
          )}
          <div className="prow__actions dialog__actions">
            <button
              type="button"
              className="btn btn--primary"
              disabled={view.reading}
              aria-busy={view.reading}
              onClick={() => input.current?.click()}
            >
              {view.reading ? t('common.working') : t('bk.choose')}
            </button>
            <button type="button" className="btn" onClick={onClose} disabled={view.reading}>
              {t('common.cancel')}
            </button>
          </div>
        </div>
      )}
      {view.at === 'summary' && backup && (
        <form
          ref={form}
          className="keyform"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            void restore(true)
          }}
        >
          <p data-testid="restore-made">
            {t('bk.made', { date: formatDateTime(locale, Date.parse(backup.manifest.created)) })}
          </p>
          <ul className="restore-parts" role="list">
            {CHOOSABLE.map((part) => {
              const line = partLine(backup, part, t, locale)
              if (!line) return null
              return (
                <li key={part} data-part={part}>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={chosen[part]}
                      disabled={!line.ok || view.busy}
                      onChange={(e) => setChosen((c) => ({ ...c, [part]: e.target.checked }))}
                    />
                    <span>{line.label}</span>
                  </label>
                  {!line.ok && <p className="error">{t('bk.part.bad')}</p>}
                  {line.left && (
                    <p className="error" data-testid="restore-left">
                      {t('bk.unread', { count: line.left })}
                    </p>
                  )}
                </li>
              )
            })}
          </ul>
          {clashes.length > 0 && chosen.skills && (
            <label className="check">
              <input
                type="checkbox"
                checked={replaceSkills}
                disabled={view.busy}
                onChange={(e) => setReplaceSkills(e.target.checked)}
              />
              <span>{t('bk.replaceSkills', { names: clashes.join(', ') })}</span>
            </label>
          )}
          {backup.flutter && Object.keys(backup.flutter.leftOut).length > 0 && (
            <div className="note" data-testid="restore-flutter">
              <p>{t('bk.fl.lead')}</p>
              <ul role="list">
                {(Object.keys(FLUTTER_LEFT_OUT) as FlutterLeftOut[]).map((kind) => {
                  const count = backup.flutter?.leftOut[kind]
                  return count ? (
                    <li key={kind} data-left-out={kind}>
                      {t(FLUTTER_LEFT_OUT[kind], { count })}
                    </li>
                  ) : null
                })}
              </ul>
            </div>
          )}
          <p className="hint">{t('bk.merge')}</p>
          {backup.manifest.contents.keys ? (
            backup.keys?.ok ? (
              <>
                <p className="note">{t('bk.keysInside')}</p>
                <SecretField
                  label={t('bk.keysPassphrase')}
                  name="backup-passphrase"
                  autoComplete="current-password"
                />
              </>
            ) : (
              <p className="error">
                {t('bk.keysInside')} {t('bk.part.bad')}
              </p>
            )
          ) : (
            <p className="note">{t('bk.keysOutside')}</p>
          )}
          {view.problem && (
            <p className="error" role="alert">
              {t(view.problem)}
            </p>
          )}
          <div className="prow__actions dialog__actions">
            <button
              type="submit"
              className="btn btn--primary"
              disabled={view.busy}
              aria-busy={view.busy}
            >
              {view.busy ? t('common.working') : t('bk.restoreNow')}
            </button>
            {backup.keys?.ok && (
              <button
                type="button"
                className="btn"
                disabled={view.busy}
                onClick={() => void restore(false)}
              >
                {t('bk.restoreNoKeys')}
              </button>
            )}
            <button type="button" className="btn" onClick={onClose} disabled={view.busy}>
              {t('common.cancel')}
            </button>
          </div>
        </form>
      )}
      {view.at === 'done' && backup && (
        <div className="keyform" role="status">
          <p className="ok">{t('bk.done')}</p>
          <ul className="restore-result" role="list">
            {resultLines(view.result, backup, view.keys, t, locale, view.keysLeft).map(
              (line, i) => (
                <li key={i} className={line.ok ? undefined : 'error'}>
                  {line.text}
                </li>
              ),
            )}
          </ul>
          <div className="prow__actions dialog__actions">
            <button type="button" className="btn btn--primary" onClick={restart}>
              {t('bk.restart')}
            </button>
          </div>
        </div>
      )}
    </Dialog>
  )
}

/**
 * Settings → App and data → Backup: what a backup is, on iPhone and iPad why it matters, when
 * the last one was made, and the two buttons. `open` / `onOpen`: the Back up dialog, which
 * "Delete everything" can open too ("Back up first").
 */
export default function BackupSection({
  open,
  onOpen,
  iosNote,
}: {
  open: boolean
  onOpen: (open: boolean) => void
  /** Say the iPhone note here (on iOS the install section above says it already). */
  iosNote: boolean
}) {
  const { t, locale } = useI18n()
  const [last, setLast] = useState(readLastBackup)
  const [restoring, setRestoring] = useState(false)
  return (
    <section className="settings__section" aria-labelledby="set-backup">
      <h2 id="set-backup" className="section-title">
        {t('bk.title')}
      </h2>
      <p className="muted">{t('bk.lead')}</p>
      {iosNote && <p className="note">{t('bk.ios')}</p>}
      <p className="small" data-testid="last-backup">
        {last ? t('bk.last', { date: formatDateTime(locale, last) }) : t('bk.never')}
      </p>
      <div className="prow__actions">
        <button type="button" className="btn btn--primary" onClick={() => onOpen(true)}>
          {t('bk.backUp')}
        </button>
        <button type="button" className="btn" onClick={() => setRestoring(true)}>
          {t('bk.restore')}
        </button>
      </div>
      {open && (
        <BackupDialog onClose={() => onOpen(false)} onSaved={() => setLast(readLastBackup())} />
      )}
      {restoring && <RestoreDialog onClose={() => setRestoring(false)} />}
    </section>
  )
}

/** The start screen's way in for a new copy of the app: restore the old copy's backup. */
export const RestoreStart = ({ open = false }: { open?: boolean }) => {
  const { t } = useI18n()
  const [restoring, setRestoring] = useState(open)
  return (
    <section className="restore-start" aria-labelledby="restore-start">
      <h2 id="restore-start" className="section-title">
        {t('bk.title')}
      </h2>
      <p className="muted small">{t('bk.start')}</p>
      <div className="prow__actions">
        <button type="button" className="btn" onClick={() => setRestoring(true)}>
          {t('bk.restore')}
        </button>
      </div>
      {restoring && <RestoreDialog onClose={() => setRestoring(false)} />}
    </section>
  )
}
