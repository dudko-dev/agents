// A file that starts with a UTF-8 byte-order mark, through `read_file` and the shipped write host
// (`vscode` stubbed with the disk): the mark stays, once, and the model never has to match it.
import assert from 'node:assert/strict'
import { readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { createWorkspaceTools } from '../src/tools/workspace-tools.ts'
import { createReviewStore, createWriteTools, planChange } from '../src/tools/write-tools.ts'
import { fsHost, tempDir } from './helpers/fs-host.ts'
import { stubVscode } from './helpers/vscode-stub.ts'

stubVscode({
  Uri: { file: (fsPath: string) => ({ fsPath, scheme: 'file' }) },
  workspace: {
    textDocuments: [],
    getConfiguration: () => ({ get: () => undefined }),
    fs: {
      stat: (uri: { fsPath: string }) => stat(uri.fsPath),
      readFile: async (uri: { fsPath: string }) => new Uint8Array(await readFile(uri.fsPath)),
      writeFile: (uri: { fsPath: string }, bytes: Uint8Array) => writeFile(uri.fsPath, bytes),
    },
  },
})
const { createVscodeWriteHost } = await import('../src/vscode-host.ts')

const BOM = '\ufeff'
const call = (input: unknown) =>
  [input as never, { toolCallId: 't', messages: [] } as never] as const

const workspace = async (text: string) => {
  const root = await tempDir()
  const file = path.join(root, 'a.cs')
  await writeFile(file, text)
  const host = fsHost([{ name: 'ws', path: root }])
  const write = createVscodeWriteHost()
  const reviews = createReviewStore()
  const writeTools = createWriteTools({ host, write, reviews })
  /** An edit as the chat makes it: planned, shown, allowed; what the file then holds. */
  const edit = async (input: Record<string, unknown>) => {
    const full = { path: 'a.cs', ...input }
    reviews.hold('t', await planChange({ host, write }, 'edit_file', full))
    reviews.attach('t', { finalText: () => undefined, close: async () => {} })
    const out = (await writeTools['edit_file']!.execute!(...call(full))) as { error?: string }
    assert.equal(out.error, undefined)
    return readFile(file, 'utf8')
  }
  const read = async () => {
    const tools = createWorkspaceTools(host)
    const out = (await tools['read_file']!.execute!(...call({ path: 'a.cs' }))) as {
      content: string
    }
    return out.content
  }
  return { edit, read, host, write }
}

test('read_file shows no byte-order mark; an edit keeps the file its one mark', async () => {
  const w = await workspace(`${BOM}first line\nsecond\n`)
  assert.equal(await w.read(), '    1  first line\n    2  second')
  const edited = await w.edit({ edits: [{ oldText: 'first line', newText: '1st line' }] })
  assert.equal(edited, `${BOM}1st line\nsecond\n`)
  const rewritten = await w.edit({ content: 'whole\n' })
  assert.equal(rewritten, `${BOM}whole\n`)
})

test('a mark in the model own text is neither matched nor written twice', async () => {
  const w = await workspace(`${BOM}first line\nsecond\n`)
  const edited = await w.edit({
    edits: [{ oldText: `${BOM}first line`, newText: `${BOM}1st line` }],
  })
  assert.equal(edited, `${BOM}1st line\nsecond\n`)
  assert.equal(await w.edit({ content: `${BOM}whole\n` }), `${BOM}whole\n`)
  // Nothing but the mark is no text to replace.
  await assert.rejects(
    planChange(w, 'edit_file', { path: 'a.cs', edits: [{ oldText: BOM, newText: 'x' }] }),
    /"oldText" is empty/,
  )
})

test('a file without a mark is given none', async () => {
  const w = await workspace('first\n')
  assert.equal(await w.edit({ content: `${BOM}second\n` }), 'second\n')
})
