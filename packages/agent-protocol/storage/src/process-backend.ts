// A backend in another process, spoken to in JSON lines on its stdio: how a storage backend in
// any language (Dart, Rust, Go, a browser page behind a bridge) meets the shared scenarios
// without a binding. THE HARNESS CONTRACT (README, "Storage conformance"):
//   the runner starts the harness command once per scenario, with a fresh empty store;
//   out (first, optional):  {"harness": {"backend": "<name>", "version": "<x>"}}
//   in, one per line:       {"id": 1, "op": "chats.put", "args": {...}}
//   out, one per request:   {"id": 1, "result": <the operation's answer>}
//                      or   {"id": 1, "error": {"code": "not_found", "message": "..."}}
//   Anything else on stdout is a failure; stderr is free. The harness exits when stdin closes.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { StorageError, type IStorageBackend } from './contract.ts'

interface IPending {
  resolve: (v: unknown) => void
  reject: (e: unknown) => void
}

export const createProcessBackend = (
  command: string,
  args: string[] = [],
  o: { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number } = {},
): IStorageBackend => {
  const child = spawn(command, args, {
    cwd: o.cwd,
    env: o.env ?? process.env,
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const pending = new Map<number, IPending>()
  let next = 1
  let name = command
  let dead: Error | undefined
  const die = (why: Error): void => {
    dead = dead ?? why
    for (const p of pending.values()) p.reject(dead)
    pending.clear()
  }
  createInterface({ input: child.stdout }).on('line', (line) => {
    if (line.trim() === '') return
    let msg: {
      id?: number
      result?: unknown
      error?: { code: string; message: string }
      harness?: { backend?: string }
    }
    try {
      msg = JSON.parse(line)
    } catch {
      die(new Error(`the harness printed a line that is not JSON: ${line.slice(0, 120)}`))
      return
    }
    if (msg.harness) {
      name = msg.harness.backend ?? name
      return
    }
    const p = typeof msg.id === 'number' ? pending.get(msg.id) : undefined
    if (!p) {
      die(new Error(`the harness answered a request nobody made: ${line.slice(0, 120)}`))
      return
    }
    pending.delete(msg.id!)
    if (msg.error) p.reject(new StorageError(msg.error.code, msg.error.message))
    else p.resolve(msg.result)
  })
  child.on('error', (e) => die(e))
  child.on('exit', (code) => die(new Error(`the harness exited (${code}) before it answered`)))
  child.stdin.on('error', () => undefined)

  return {
    get name() {
      return name
    },
    call: (op, callArgs) =>
      new Promise((resolve, reject) => {
        if (dead) return reject(dead)
        const id = next
        next += 1
        const timer = setTimeout(() => {
          pending.delete(id)
          reject(new Error(`the harness did not answer ${op} in ${o.timeoutMs ?? 30_000} ms`))
        }, o.timeoutMs ?? 30_000)
        pending.set(id, {
          resolve: (v) => {
            clearTimeout(timer)
            resolve(v)
          },
          reject: (e) => {
            clearTimeout(timer)
            reject(e)
          },
        })
        child.stdin.write(`${JSON.stringify({ id, op, args: callArgs })}\n`)
      }),
    close: () =>
      new Promise((resolve) => {
        if (child.exitCode !== null || child.killed) return resolve()
        child.once('exit', () => resolve())
        child.stdin.end()
        setTimeout(() => child.kill(), 2000).unref()
      }),
  }
}
