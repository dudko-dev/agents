#!/usr/bin/env node
// A minimal MCP server over stdio for tests/mcp_stdio.rs: newline-delimited JSON-RPC, written by
// hand from the specification (no SDK). It also writes lines that are not JSON-RPC (a banner, a
// debug line), as a server started through a dev runner does.
//
// Switches (environment):
// - STDIO_STARTS=<file>: append a line per process started.
// - STDIO_DISCOVER=silent | modern: never answer `server/discover`, or answer it with
//   2026-07-28 and serve that revision (default: 2025, "Method not found").
// - STDIO_STUBBORN=1: stay alive when stdin closes and ignore SIGTERM (exits by itself after 20 s).
// - STDIO_LISTEN=1 (with STDIO_DISCOVER=modern): announce tool list changes and serve
//   `subscriptions/listen` over the pipe: acknowledged with the subscription's id in `_meta`, the
//   `notify` tool's notice sent only to an open subscription, `unlisten` (a tool) ends it from
//   this side (`notifications/cancelled`); STDIO_CALLS records `listen <id>` / `cancelled <id>`.
// - STDIO_LINGER=1: stay alive when stdin closes, but end on SIGTERM.
// - STDIO_TERM=<file>: append a line `term <pid>` when SIGTERM arrives (then end, unless stubborn).
// - STDIO_CALLS=<file>: append a line per `tools/call` received (its tool's name).
// - STDIO_SLOW_LIST_MS=<ms>: answer every `tools/list` after this process's first that late.
// - STDIO_SLOW_RESTART_MS=<ms> (with STDIO_STARTS): a process that is not the first one started
//   answers `initialize` that late (a reconnect that takes its time).
// - STDIO_STDERR=flood: before serving, write to stderr one line of 1 MiB, then 2000 lines of
//   about 100 bytes (each with an escape character) - more than a pipe holds unread.
//
// Tools: `env` (the named variables of this process), `argv` (its arguments), `echo`, `die`
// (exit without answering), `hang` (never answer), `big` (answer with a line of `bytes` bytes),
// `notify` (send tools/list_changed, then answer), `pause` (answer, then read nothing from stdin
// for `ms` milliseconds).

import { appendFileSync, readFileSync, writeSync } from 'node:fs'
import { createInterface } from 'node:readline'

process.stdout.write('stdio-mcp starting...\n')
if (process.env.STDIO_STARTS) {
  appendFileSync(process.env.STDIO_STARTS, `start ${process.pid}\n`)
}
const restarted =
  process.env.STDIO_STARTS !== undefined &&
  readFileSync(process.env.STDIO_STARTS, 'utf8').trim().split('\n').length > 1
const later = (ms, fn) => (ms > 0 ? setTimeout(fn, ms) : fn())
let lists = 0
if (process.env.STDIO_STDERR === 'flood') {
  // Blocking writes to fd 2 (`process.stderr` would queue them in memory instead): an
  // undrained pipe stops this process here, before it serves anything.
  writeSync(2, 'E'.repeat(1024 * 1024) + '\n')
  for (let i = 0; i < 2000; i++) {
    writeSync(2, `flood ${i} \u001b[31m` + 'f'.repeat(80) + '\n')
  }
}
const DISCOVER = process.env.STDIO_DISCOVER
const modern = DISCOVER === 'modern'
const complete = modern ? { resultType: 'complete', ttlMs: 0, cacheScope: 'private' } : {}
const stubborn = process.env.STDIO_STUBBORN === '1'
const linger = stubborn || process.env.STDIO_LINGER === '1'
process.on('SIGTERM', () => {
  if (process.env.STDIO_TERM) {
    appendFileSync(process.env.STDIO_TERM, `term ${process.pid}\n`)
  }
  if (!stubborn) {
    process.exit(0)
  }
})
if (linger) {
  setTimeout(() => process.exit(0), 20_000)
}

const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n')
const listens = process.env.STDIO_LISTEN === '1'
let listener = null
const record = (line) => {
  if (process.env.STDIO_CALLS) {
    appendFileSync(process.env.STDIO_CALLS, `${line}\n`)
  }
}
const SUB = 'io.modelcontextprotocol/subscriptionId'
const text = (id, value) =>
  send({ jsonrpc: '2.0', id, result: { ...complete, content: [{ type: 'text', text: value }] } })
const NAMES = ['env', 'argv', 'echo', 'die', 'hang', 'big', 'notify', 'unlisten', 'pause']
const TOOLS = NAMES.map((name) => ({ name, inputSchema: { type: 'object' } }))

const rl = createInterface({ input: process.stdin })
rl.on('line', (line) => {
  let req
  try {
    req = JSON.parse(line)
  } catch {
    return
  }
  if (req.id === undefined) {
    if (req.method === 'notifications/cancelled' && req.params?.requestId === listener) {
      record(`cancelled ${listener}`)
      listener = null
    }
    return
  }
  if (req.method === 'subscriptions/listen' && modern && listens) {
    listener = req.id
    record(`listen ${req.id}`)
    send({
      jsonrpc: '2.0',
      method: 'notifications/subscriptions/acknowledged',
      params: { _meta: { [SUB]: req.id }, notifications: req.params?.notifications ?? {} },
    })
    return
  }
  if (req.method === 'server/discover' && DISCOVER === 'silent') {
    return
  }
  if (req.method === 'server/discover' && modern) {
    send({
      jsonrpc: '2.0',
      id: req.id,
      result: {
        ...complete,
        supportedVersions: ['2026-07-28'],
        capabilities: { tools: listens ? { listChanged: true } : {} },
        instructions: 'stdio, the modern way',
        _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'stdio-mcp', version: '0.0.1' } },
      },
    })
    return
  }
  if (req.method === 'initialize' && modern) {
    send({
      jsonrpc: '2.0',
      id: req.id,
      error: { code: -32022, message: 'Unsupported protocol version' },
    })
    return
  }
  if (req.method === 'initialize') {
    later(restarted ? Number(process.env.STDIO_SLOW_RESTART_MS ?? 0) : 0, () => send({
      jsonrpc: '2.0',
      id: req.id,
      result: {
        protocolVersion: req.params?.protocolVersion ?? '2025-11-25',
        capabilities: { tools: { listChanged: true } },
        serverInfo: { name: 'stdio-mcp', version: '0.0.1' },
        instructions: 'stdio instructions',
      },
    }))
    return
  }
  if (req.method === 'tools/list') {
    process.stdout.write('[debug] listing tools\n')
    lists += 1
    later(lists > 1 ? Number(process.env.STDIO_SLOW_LIST_MS ?? 0) : 0, () =>
      send({ jsonrpc: '2.0', id: req.id, result: { ...complete, tools: TOOLS } }),
    )
    return
  }
  if (req.method === 'tools/call') {
    const name = req.params?.name
    const args = req.params?.arguments ?? {}
    if (process.env.STDIO_CALLS) {
      appendFileSync(process.env.STDIO_CALLS, `${name}\n`)
    }
    if (name === 'env') {
      const names = args.names ?? []
      text(req.id, JSON.stringify(Object.fromEntries(names.map((n) => [n, process.env[n] ?? null]))))
    } else if (name === 'argv') {
      text(req.id, JSON.stringify(process.argv.slice(2)))
    } else if (name === 'echo') {
      text(req.id, String(args.text ?? ''))
    } else if (name === 'die') {
      process.exit(3)
    } else if (name === 'hang') {
      // never answered
    } else if (name === 'big') {
      text(req.id, 'x'.repeat(Number(args.bytes ?? 0)))
    } else if (name === 'pause') {
      process.stdin.pause()
      setTimeout(() => process.stdin.resume(), Number(args.ms ?? 0))
      text(req.id, 'paused')
    } else if (name === 'notify') {
      if (!modern) {
        send({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })
      } else if (listener !== null) {
        send({
          jsonrpc: '2.0',
          method: 'notifications/tools/list_changed',
          params: { _meta: { [SUB]: listener } },
        })
      }
      text(req.id, 'notified')
    } else if (name === 'unlisten') {
      if (listener !== null) {
        send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: listener } })
        listener = null
      }
      text(req.id, 'unlistened')
    } else {
      send({ jsonrpc: '2.0', id: req.id, error: { code: -32602, message: 'Unknown tool' } })
    }
    return
  }
  send({ jsonrpc: '2.0', id: req.id, error: { code: -32601, message: 'Method not found' } })
})

rl.on('close', () => {
  if (!linger) {
    process.exit(0)
  }
})
