import { Component, type ErrorInfo, type ReactNode } from 'react'
import { useI18n } from '../i18n/react.tsx'
import { STORAGE } from '../storage.ts'
import { Mark } from './Mark.tsx'

/**
 * "Reset this chat": the most recent saved chat is removed - a chat whose saved content breaks
 * the page would otherwise break it again on every start - and the page loads again.
 */
export const resetLatestChat = async (): Promise<void> => {
  try {
    const { ChatHistoryStore } = await import('@dudko.dev/agent-web-react')
    const store = new ChatHistoryStore({ dbName: STORAGE.chats })
    const [latest] = await store.list()
    if (latest) await store.delete(latest.id)
  } catch {
    /* nothing to remove */
  }
  window.location.reload()
}

const Crashed = () => {
  const { t } = useI18n()
  return (
    <div className="page crashed" role="alert">
      <Mark size={36} />
      <h1>{t('app.crashed')}</h1>
      <div className="crashed__actions">
        <button type="button" className="btn btn--primary" onClick={() => window.location.reload()}>
          {t('pwa.reload')}
        </button>
        <button type="button" className="btn" onClick={() => void resetLatestChat()}>
          {t('app.resetChat')}
        </button>
      </div>
    </div>
  )
}

/** The root of the page: a render that throws shows "Reload" / "Reset this chat", never a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  override componentDidCatch(error: unknown, info: ErrorInfo) {
    // The error's name only: a message could carry what the page was showing.
    console.error(
      'The page failed to render:',
      (error as Error)?.name ?? 'error',
      info.componentStack?.split('\n')[1]?.trim(),
    )
  }
  override render() {
    return this.state.failed ? <Crashed /> : this.props.children
  }
}
