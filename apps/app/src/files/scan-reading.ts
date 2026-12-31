/**
 * The scans being read into the composer, for the line that says so ("Reading the scan …: page 3
 * of 20") and its Stop: an external store (`useSyncExternalStore`). A reading belongs to the chat
 * whose box it goes into ('' where chats are not told apart): one per chat - the composer converts
 * the files of one drop one after the other -, and another chat neither ends it nor stops it. Stop
 * aborts the reading's signal; the pages read so far are kept (`files/attach.ts`). `stopAll` when
 * the chat screen goes away.
 */
export interface ScanReadingState {
  name: string
  /** Pages read so far, and the pages to read. */
  done: number
  total: number
}

interface Reading {
  state: ScanReadingState
  controller: AbortController
}

export class ScanReadings {
  private readonly current = new Map<string, Reading>()
  private readonly listeners = new Set<() => void>()

  /** A reading starts: its signal, how to say a page is done, and how to end it. */
  start(
    name: string,
    total: number,
    chat = '',
  ): { signal: AbortSignal; step: (done: number) => void; end: () => void } {
    this.current.get(chat)?.controller.abort()
    const entry = { state: { name, done: 0, total }, controller: new AbortController() }
    this.current.set(chat, entry)
    this.emit()
    return {
      signal: entry.controller.signal,
      step: (done) => {
        if (this.current.get(chat) !== entry) return
        entry.state = { ...entry.state, done: Math.min(done, total) }
        this.emit()
      },
      end: () => {
        if (this.current.get(chat) !== entry) return
        this.current.delete(chat)
        this.emit()
      },
    }
  }

  /** The person's Stop of the reading of the chat shown: it ends with the pages it has. */
  stop(chat = ''): void {
    this.of(chat)?.controller.abort()
  }

  stopAll(): void {
    for (const reading of this.current.values()) reading.controller.abort()
    this.current.clear()
    this.emit()
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly snapshot = (chat = ''): ScanReadingState | undefined => this.of(chat)?.state

  private of(chat: string): Reading | undefined {
    return this.current.get(chat) ?? this.current.get('')
  }

  private emit(): void {
    for (const l of this.listeners) l()
  }
}
