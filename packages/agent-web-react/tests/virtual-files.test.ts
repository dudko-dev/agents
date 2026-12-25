import { renderHook } from './helpers/render-hook.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { VirtualFileSystem } from '@dudko.dev/agent-web'
import { useVirtualFiles } from '../dist/index.js'

// Node has no FileReader: the one call `upload` makes of it.
;(globalThis as { FileReader?: unknown }).FileReader ??= class {
  result = ''
  onload?: () => void
  readAsDataURL(blob: Blob): void {
    void blob.arrayBuffer().then((bytes) => {
      const type = blob.type || 'application/octet-stream'
      this.result = `data:${type};base64,${Buffer.from(bytes).toString('base64')}`
      this.onload?.()
    })
  }
}

test('useVirtualFiles.upload: a file with no type is text when its name says so', async (t) => {
  const vfs = new VirtualFileSystem({ memory: true })
  const view = renderHook(() => useVirtualFiles(vfs), undefined)
  t.after(() => view.unmount())
  await view.flush()
  const stored = async (file: File) => {
    await view.result.current.upload(file)
    const saved = await vfs.read(`/uploads/${file.name}`)
    return [saved?.encoding, saved?.mimeType]
  }

  for (const name of ['main.py', 'Cargo.toml', 'server.log']) {
    assert.deepEqual(await stored(new File(['текст'], name)), ['utf8', 'text/plain'], name)
  }
  assert.equal(await view.result.current.text('/uploads/main.py'), 'текст')
  assert.deepEqual(await stored(new File(['{}'], 'a.json', { type: 'application/json' })), [
    'utf8',
    'application/json',
  ])
  assert.deepEqual(await stored(new File([new Uint8Array([0, 159, 146])], 'blob.bin')), [
    'base64',
    'application/octet-stream',
  ])
  // A type the browser did give is believed over the name.
  assert.deepEqual(
    await stored(new File([new Uint8Array([71, 64, 0])], 'clip.ts', { type: 'video/mp2t' })),
    ['base64', 'video/mp2t'],
  )
})
