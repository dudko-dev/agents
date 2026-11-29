/**
 * The scan being read into the composer, for the line that says so ("Reading the scan …: page 3
 * of 20") and its Stop: an external store (`useSyncExternalStore`), one reading at a time - the
 * composer converts the files of one drop one after the other. Stop aborts the reading's signal;
 * the pages read so far are kept (`files/attach.ts`). `stopAll` when the chat goes away.
 */
export interface ScanReadingState {
  name: string
  /** Pages read so far, and the pages to read. */
  done: number
  total: number
}

export class ScanReadings {
  private current: { state: ScanReadingState; controller: AbortController } | undefined
  private readonly listeners = new Set<() => void>()

  /** A reading starts: its signal, how to say a page is done, and how to end it. */
  start(
    name: string,
    total: number,
  ): { signal: AbortSignal; step: (done: number) => void; end: () => void } {
    this.current?.controller.abort()
    const entry = { state: { name, done: 0, total }, controller: new AbortController() }
    this.current = entry
    this.emit()
    return {
      signal: entry.controller.signal,
      step: (done) => {
        if (this.current !== entry) return
        entry.state = { ...entry.state, done: Math.min(done, total) }
        this.emit()
      },
      end: () => {
        if (this.current !== entry) return
        this.current = undefined
        this.emit()
      },
    }
  }

  /** The person's Stop: the reading ends with the pages it has. */
  stop(): void {
    this.current?.controller.abort()
  }

  stopAll(): void {
    this.stop()
    this.current = undefined
    this.emit()
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly snapshot = (): ScanReadingState | undefined => this.current?.state

  private emit(): void {
    for (const l of this.listeners) l()
  }
}
