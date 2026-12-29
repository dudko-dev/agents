/**
 * One path to a provider. It talks to the page only through `host`:
 *   host.audio    the AudioEngine (player, meter)
 *   host.run      the Run being measured
 *   host.log      the log (redacts keys)
 *   host.secrets  register every minted token here before using it
 *   host.toolMs   how long the stub task "works"
 *   host.now()    the clock
 */
export class Transport {
  constructor(host, options, keys) {
    Object.assign(this, { host, options, keys, closed: false, timers: new Map() })
  }

  /** Times one step of connecting; a failure is logged in the provider's own words. */
  async step(name, work) {
    const from = this.host.now()
    const entry = { name, ms: null, ok: false }
    this.host.run.connect.steps.push(entry)
    try {
      const result = await work()
      entry.ok = true
      return result
    } finally {
      entry.ms = Math.round(this.host.now() - from)
      this.host.log.info(`${name}: ${entry.ok ? 'ok' : 'FAILED'}, ${entry.ms} ms`)
    }
  }

  fail(where, error) {
    if (this.closed) return
    const text = error instanceof Error ? error.message : String(error)
    const entry = this.host.log.error(where, text)
    this.host.run.error(where, entry.detail)
  }

  lost(name, e) {
    if (this.closed) return
    this.fail(name, `closed: code ${e.code}, reason ${JSON.stringify(e.reason)}`)
    this.host.lost()
  }

  /** The stub. `finish(result)` hands the result back in the provider's own way. */
  runTask({ id, name, args }, finish) {
    const { host } = this
    if (name !== 'task_start') return finish({ error: `no function "${name}"` })
    host.log.info(`task_start(${JSON.stringify(args)}): runs for ${host.toolMs} ms`)
    host.run.toolStart(host.now(), id, String(args?.title ?? ''))
    const timer = setTimeout(() => {
      this.timers.delete(id)
      host.run.toolEnd(host.now(), id)
      host.log.info(`task_start "${args?.title}" is done`)
      finish({ status: 'done', summary: `Задача «${args?.title}» готова.` })
    }, host.toolMs)
    this.timers.set(id, timer)
  }

  cancelTask(id) {
    if (!this.timers.has(id)) return
    clearTimeout(this.timers.get(id))
    this.timers.delete(id)
    this.host.run.toolEnd(this.host.now(), id, 'cancelled')
  }

  interrupted(by) {
    const cut = this.host.run.interrupted(this.host.now(), by)
    if (cut) this.host.log.info(`Interrupted (${by}), stage ${cut.stage}: ${cut.verdict}`)
  }

  mic() {}
  userStart() {}
  userEnd() {}

  close() {
    this.closed = true
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
  }
}
