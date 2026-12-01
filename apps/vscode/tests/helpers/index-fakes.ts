// Doubles for the code index's tests: a fake embedder (a bag of words hashed into a small vector,
// so texts that share words are close - and it records every text it was sent) and a source that
// lists a folder by walking it (links listed as they are - the index's own guards must catch them).
import { readdir } from 'node:fs/promises'
import path from 'node:path'
import type { Embedder, IndexSource } from '../../src/index/code-index.ts'
import { queryWords } from '../../src/index/rank.ts'
import { DEFAULT_DENY, type WorkspaceFolder } from '../../src/tools/paths.ts'

export const DIMS = 128

const hashOf = (w: string): number => {
  let h = 2166136261
  for (let i = 0; i < w.length; i += 1) h = Math.imul(h ^ w.charCodeAt(i), 16777619)
  return (h >>> 0) % DIMS
}

export interface FakeEmbedder extends Embedder {
  /** Every text sent, in order. */
  sent: string[]
  calls: number
  fail?: boolean
}

export const fakeEmbedder = (id = 'fake:words'): FakeEmbedder => {
  const e: FakeEmbedder = {
    id,
    sent: [],
    calls: 0,
    embed: async (texts) => {
      e.calls += 1
      if (e.fail) throw new Error('provider down')
      e.sent.push(...texts)
      return texts.map((t) => {
        const v = new Array<number>(DIMS).fill(0)
        for (const w of queryWords(t)) v[hashOf(w)]! += 1
        v[DIMS - 1]! += 0.01
        return v
      })
    },
  }
  return e
}

export interface WalkSource extends IndexSource {
  deny: string[]
  /** Paths the listing leaves out (as `.gitignore` would). */
  ignored: Set<string>
  outlines: Map<string, unknown>
}

export const walkSource = (folders: WorkspaceFolder[]): WalkSource => {
  const src: WalkSource = {
    deny: [...DEFAULT_DENY],
    ignored: new Set(),
    outlines: new Map(),
    folders: () => folders,
    denyPatterns: () => src.deny,
    listFiles: async (folder, req) => {
      const out: string[] = []
      const walk = async (dir: string, rel: string) => {
        for (const e of await readdir(dir, { withFileTypes: true })) {
          const r = rel ? `${rel}/${e.name}` : e.name
          if (e.isDirectory()) await walk(path.join(dir, e.name), r)
          else if (!src.ignored.has(r) && req.accept(r)) out.push(r)
        }
      }
      await walk(folder.path, '')
      out.sort()
      const only = req.glob?.startsWith('/') ? req.glob.slice(1).replace(/\\(.)/g, '$1') : undefined
      const files = only ? out.filter((f) => f === only) : out
      return { files: files.slice(0, req.max), truncated: files.length > req.max }
    },
    outline: async (real) => src.outlines.get(real) as never,
  }
  return src
}
