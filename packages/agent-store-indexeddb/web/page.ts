// The page every browser test of this package runs in (the bundle `build/page.js`, made by
// scripts/build-pages.mjs from this file): the package's own code on `globalThis.__lib`, and the
// harness the contract's runner drives (`__lib.harness`).
//
// The page holds no logic of its own and is never shipped: it only hands the browser's IndexedDB,
// BroadcastChannel and Web Locks to the code under test, and lets a test call it from outside
// (`page.evaluate`).
import { ConformanceStore } from '../src/conformance.ts'
import { StoreCore } from '../src/core.ts'
import * as idb from '../src/idb.ts'
import * as lib from '../src/index.ts'
import { base64ToBytes, bytesToBase64 } from '../src/ports.ts'
import { Sha256 } from '../src/sha256.ts'
import { PACKAGE_VERSION } from '../src/version.ts'

/**
 * A fresh `ConformanceStore` in the database `name`, one call at a time, the answer as a line of
 * JSON text: what `tool/browser-harness.mjs` carries the runner's lines to.
 */
const harness = async (name: string): Promise<void> => {
  const store = await ConformanceStore.open(name)
  const answer = async (op: string, argsJson: string): Promise<string> => {
    try {
      const args = JSON.parse(argsJson) as Record<string, unknown>
      return JSON.stringify({ result: await store.call(op, args) })
    } catch (e) {
      const code = (e as { code?: unknown }).code
      return JSON.stringify({
        error: {
          code: typeof code === 'string' ? code : 'internal',
          message: e instanceof Error ? e.message : String(e),
        },
      })
    }
  }
  Object.assign(globalThis, { __call: answer })
}

/** What a test needs in the page and the package does not export. */
const t = {
  /** `{ ok }` or `{ error: { code, message } }`: an error crosses `page.evaluate` as data. */
  attempt: async <T>(f: () => Promise<T>) => {
    try {
      return { ok: await f() }
    } catch (e) {
      const code = (e as { code?: unknown }).code
      return {
        error: {
          code: typeof code === 'string' ? code : 'internal',
          name: e instanceof Error ? e.name : typeof e,
          message: e instanceof Error ? e.message : String(e),
        },
      }
    }
  },
  /** `n` bytes of a repeatable pattern (the same `seed`, the same bytes). */
  bytes: (n: number, seed = 1): Uint8Array => {
    const out = new Uint8Array(n)
    let x = seed >>> 0 || 1
    for (let i = 0; i < n; i += 1) {
      x ^= x << 13
      x >>>= 0
      x ^= x >>> 17
      x ^= x << 5
      x >>>= 0
      out[i] = x & 255
    }
    return out
  },
  b64: bytesToBase64,
  fromB64: base64ToBytes,
  hex: (bytes: Uint8Array): string => new Sha256().update(bytes).hex(),
  /** The SHA-256 the browser itself computes, to hold the package's own to. */
  subtleHex: async (bytes: Uint8Array): Promise<string> =>
    [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource))]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join(''),
  equal: (a: Uint8Array, b: Uint8Array): boolean => {
    if (a.length !== b.length) return false
    for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false
    return true
  },
  sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
}

Object.assign(globalThis, {
  __lib: { ...lib, ConformanceStore, StoreCore, Sha256, idb, harness, t },
  __version: PACKAGE_VERSION,
  __ready: true,
})
