// The contract's own scenarios through the real browser: the shared runner of
// packages/agent-protocol/storage drives a harness (tool/browser-harness.ts) that carries each call
// to a fresh `ConformanceStore` in Chromium. Every scenario of the contract, and every chat-merge
// case, on IndexedDB.
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'

const root = fileURLToPath(new URL('..', import.meta.url))
const NODE = ['--experimental-strip-types', '--disable-warning=ExperimentalWarning']

const run = (args: string[]): Promise<{ code: number | null; out: string }> =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [...NODE, ...args], { cwd: root })
    let out = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (out += d))
    child.on('close', (code) => resolve({ code, out }))
  })

test('every scenario of the contract passes on IndexedDB', async () => {
  test.setTimeout(15 * 60_000)
  // `--require-all`: this backend has every operation, the optional ones too.
  const r = await run([
    '../agent-protocol/storage/src/cli.ts',
    '--require-all',
    '--',
    process.execPath,
    ...NODE,
    'tool/browser-harness.ts',
  ])
  expect(r.out).toMatch(/30\/30 scenarios passed/)
  expect(r.out).not.toMatch(/^skip/m)
  expect(r.out).not.toMatch(/^FAIL/m)
  expect(r.code).toBe(0)
})

test('every chat-merge case of the contract passes on IndexedDB', async () => {
  test.setTimeout(15 * 60_000)
  const r = await run(['tool/merge-cases.ts'])
  expect(r.out).toMatch(/(\d+)\/\1 merge cases passed/)
  expect(r.out).not.toMatch(/^FAIL/m)
  expect(r.code).toBe(0)
})
