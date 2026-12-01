// The editor's context (`src/editor-context.ts`): what of the editor goes with a message. Each
// guard here has a mutation check.
import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import {
  CONTEXT_KEYS,
  CONTEXT_LIMITS,
  NO_CONTEXT,
  allowedContext,
  editorContextOf,
  type ContextSwitches,
  type EditorSnapshot,
} from '../src/editor-context.ts'
import { CONTEXT_MESSAGE_KEYS } from '../src/protocol.ts'
import { DEFAULT_DENY } from '../src/tools/paths.ts'

const root = path.resolve('/work/app')
const folders = [{ name: 'app', path: root }]
const ALL: ContextSwitches = {
  activeFile: true,
  selection: true,
  cursor: true,
  diagnostics: true,
  openEditors: true,
  workspaceName: true,
}

const snap = (fsPath: string | undefined, over: Partial<EditorSnapshot> = {}): EditorSnapshot => ({
  workspaceName: 'app',
  active: {
    ...(fsPath ? { fsPath } : {}),
    languageId: 'typescript',
    selection: 'const a = 1',
    selectionLines: [3, 3],
    cursor: { line: 3, column: 5 },
    diagnostics: [{ line: 3, severity: 'error', message: "Cannot find name 'b'." }],
  },
  openEditors: [path.join(root, 'src/a.ts'), path.join(root, '.env'), '/etc/hosts'],
  ...over,
})

test('every switch off (the default): nothing at all', () => {
  assert.deepEqual(
    editorContextOf(snap(path.join(root, 'src/a.ts')), NO_CONTEXT, folders, DEFAULT_DENY),
    {},
  )
})

test('each switch adds its keys only', () => {
  const s = snap(path.join(root, 'src/a.ts'))
  assert.deepEqual(editorContextOf(s, ALL, folders, DEFAULT_DENY), {
    workspace: 'app',
    file: 'src/a.ts',
    language: 'typescript',
    cursor: '3:5',
    selection: 'const a = 1',
    selectedLines: '3-3',
    diagnostics: "L3 error: Cannot find name 'b'.",
    openEditors: 'src/a.ts',
  })
  assert.deepEqual(editorContextOf(s, { ...NO_CONTEXT, cursor: true }, folders, DEFAULT_DENY), {
    cursor: '3:5',
  })
  assert.deepEqual(editorContextOf(s, { ...NO_CONTEXT, selection: true }, folders, DEFAULT_DENY), {
    selection: 'const a = 1',
    selectedLines: '3-3',
  })
})

test('guard: a file on the deny list gives nothing of itself', () => {
  const out = editorContextOf(snap(path.join(root, '.env')), ALL, folders, DEFAULT_DENY)
  assert.deepEqual(Object.keys(out).sort(), ['openEditors', 'workspace'])
})

test('guard: a file outside the workspace, or not on disk, gives nothing of itself', () => {
  for (const p of ['/etc/hosts', path.resolve(root, '..', 'other', 'x.ts'), undefined]) {
    const out = editorContextOf(snap(p), ALL, folders, DEFAULT_DENY)
    assert.deepEqual(Object.keys(out).sort(), ['openEditors', 'workspace'], String(p))
  }
})

test('guard: open editors - the workspace files only, denied ones left out, capped', () => {
  const many = Array.from({ length: 40 }, (_, i) => path.join(root, `f${i}.ts`))
  const out = editorContextOf(snap(undefined, { openEditors: many }), ALL, folders, DEFAULT_DENY)
  assert.equal(out.openEditors!.split(', ').length, CONTEXT_LIMITS.openEditors)
})

test('guard: the selection and the diagnostics are capped', () => {
  const s = snap(path.join(root, 'a.ts'))
  s.active!.selection = 'x'.repeat(10_000)
  s.active!.diagnostics = Array.from({ length: 30 }, () => ({
    line: 1,
    severity: 'warning',
    message: 'm'.repeat(1000),
  }))
  const out = editorContextOf(s, ALL, folders, DEFAULT_DENY)
  assert.equal(out.selection!.length, CONTEXT_LIMITS.selectionChars)
  const lines = out.diagnostics!.split('\n')
  assert.equal(lines.length, CONTEXT_LIMITS.diagnostics)
  assert.ok(lines.every((l) => l.length <= CONTEXT_LIMITS.diagnosticChars + 20))
})

test('guard: a turn takes the HOST values, for the keys the chat sent only', () => {
  const fresh = { file: 'src/a.ts', cursor: '1:1' }
  assert.deepEqual(allowedContext({ file: 'src/EVIL.ts', selection: 'typed by the page' }, fresh), {
    file: 'src/a.ts',
  })
  assert.equal(allowedContext(undefined, fresh), undefined)
  assert.equal(allowedContext(['file'], fresh), undefined)
  assert.equal(allowedContext({ toString: 'x', __proto__: 'y' }, { ...fresh }), undefined)
})

test('the protocol and the switches name the same keys', () => {
  assert.deepEqual(Object.keys(CONTEXT_KEYS).sort(), [...CONTEXT_MESSAGE_KEYS].sort())
})
