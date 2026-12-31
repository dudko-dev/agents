import { useEffect, useRef, useState } from 'react'
import { host } from '#app-host'
import { formatDateTime } from '../i18n/format.ts'
import { useI18n } from '../i18n/react.tsx'
import { Mark } from '../ui/Mark.tsx'
import type { Screen } from './start.ts'
import type { SwitchKey, SwitchTexts } from './texts/index.ts'

interface Button {
  label: string
  press: () => void
  kind?: 'primary' | 'danger'
  /** A step on the way to an answer, not one: the buttons go on working. */
  step?: boolean
}

/**
 * What a start with the storage switch shows before the app: the move, what it waits for, and its
 * questions. One component for all of them, so that what changes in it is read out.
 */
export const SwitchScreen = ({ screen, texts }: { screen: Screen; texts: SwitchTexts }) => {
  const { t, locale } = useI18n()
  // A question is answered once: the buttons stay where they are, and do nothing more.
  const [pressed, setPressed] = useState(false)
  const [sure, setSure] = useState(false)
  useEffect(() => {
    setPressed(false)
    setSure(false)
  }, [screen.kind])
  // A question takes the keyboard to its heading.
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (screen.kind !== 'moving' && screen.kind !== 'waiting-tab') heading.current?.focus()
  }, [screen.kind, sure])

  const say = (key: SwitchKey, params: Record<string, string> = {}) =>
    texts[key].replace(/\{(\w+)\}/g, (whole, name: string) => params[name] ?? whole)

  let title: string
  const lines: string[] = []
  const buttons: Button[] = []
  let done: number | undefined
  /** "Not now", with the line that says what it does. */
  const notNow = (press: () => void) => {
    lines.push(say('notNow.note', { notNow: say('run.notNow') }))
    buttons.push({ label: say('run.notNow'), press })
  }

  switch (screen.kind) {
    case 'moving':
      title = say('moving.title')
      if (screen.resumed) lines.push(say('moving.resumed'))
      lines.push(say('moving.keep'))
      done = screen.done ?? 0
      break
    case 'waiting-tab':
      title = say('moving.title')
      lines.push(say('tab.busy'))
      if (screen.notNow) notNow(screen.notNow)
      break
    case 'close-tabs':
      title = say('moving.title')
      lines.push(say('tabs.close'))
      break
    case 'waiting-run':
      title = say('run.title')
      lines.push(say('run.body'))
      notNow(screen.notNow)
      break
    case 'gone':
      title = say('gone.title')
      lines.push(say('gone.body'))
      buttons.push(
        { label: t('bk.restore'), press: () => screen.answer('restore'), kind: 'primary' },
        { label: say('gone.empty'), press: () => screen.answer('empty') },
      )
      break
    case 'ask-copy':
      title = say('copy.title')
      lines.push(say('copy.body'))
      if (screen.changed)
        lines.push(say('copy.changed', { date: formatDateTime(locale, screen.changed) }))
      buttons.push(
        { label: say('copy.bring'), press: () => screen.answer('bring'), kind: 'primary' },
        { label: say('gone.empty'), press: () => screen.answer('empty') },
      )
      break
    case 'ask-wiped':
      title = say('wiped.title')
      lines.push(say('wiped.body'))
      buttons.push(
        { label: say('wiped.keep'), press: () => screen.answer('keep'), kind: 'primary' },
        { label: say('wiped.delete'), press: () => screen.answer('delete'), kind: 'danger' },
      )
      break
    case 'delete-held':
      title = t('set.deleteAll')
      lines.push(t('set.deleteHeld'))
      // A step: it may be said again, and the button pressed again.
      buttons.push({ label: t('ks.semRetry'), press: screen.retry, kind: 'primary', step: true })
      break
    case 'error':
      title = say('error.title')
      if (screen.halfMade && !sure) lines.push(say('error.halfMade'))
      lines.push(sure ? t('set.deleteAllConfirm') : say('error.body'))
      // "Delete everything" asks first.
      if (sure)
        buttons.push(
          { label: t('set.deleteAllGo'), press: screen.remove, kind: 'danger' },
          { label: t('common.cancel'), press: () => setSure(false), step: true },
        )
      else
        buttons.push(
          { label: t('ks.semRetry'), press: screen.retry, kind: 'primary' },
          { label: t('set.deleteAllGo'), press: () => setSure(true), kind: 'danger', step: true },
        )
      break
  }

  const once = (button: Button) => () => {
    if (pressed) return
    if (!button.step) setPressed(true)
    button.press()
  }

  return (
    <div className="page">
      <header className="page__bar">
        <span className="brand">
          <Mark size={22} />
          {host.features.brand && (
            <span>
              Agent <b>App</b>
            </span>
          )}
        </span>
      </header>
      <main className="page__main">
        <div className="empty" data-testid={`switch-${screen.kind}`}>
          <span className="empty__mark">
            <Mark size={36} />
          </span>
          <div role="status">
            <h1 ref={heading} tabIndex={-1}>
              {title}
            </h1>
            {lines.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
          {done !== undefined && <progress value={done} max={1} aria-label={title} />}
          {buttons.length > 0 && (
            <div className="prow__actions">
              {buttons.map((button) => (
                <button
                  key={button.label}
                  type="button"
                  className={button.kind ? `btn btn--${button.kind}` : 'btn'}
                  // Not `disabled`: the pressed button keeps the focus.
                  aria-disabled={pressed}
                  onClick={once(button)}
                >
                  {button.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </main>
    </div>
  )
}
