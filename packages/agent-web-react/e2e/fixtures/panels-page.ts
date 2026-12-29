import { createElement, useMemo } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { VirtualFileSystem } from '@dudko.dev/agent-web'
import { AgentChat, useAgent, type AgentChatProps } from '../../dist/index.js'
import styles from '../../dist/styles.css'
import { scriptedModel } from '../../../agent-web/tests/helpers/scripted-model.ts'
import { addStyles, mountPoint } from './mount.ts'

/**
 * A TEST-ONLY page: `<AgentChat>` with both side panels over a workspace the test fills - for the
 * side panels' widths, the Files panel's folders and previews, and how they move. The model is
 * never asked.
 *
 * Not part of the demo, not part of any published package and never deployed: `page-server.ts`
 * bundles this file when the browser test starts and serves it on loopback for that test alone.
 */

export interface PanelsPageOptions {
  /** Files written before the chat is drawn (`path` → content; `.png` as a picture). */
  files?: Record<string, string>
  chat?: Partial<
    Pick<
      AgentChatProps,
      | 'resizableHistory'
      | 'resizableFiles'
      | 'historyWidth'
      | 'filesWidth'
      | 'fileFolders'
      | 'openFolders'
      | 'showFilesMenu'
      | 'showFilesNote'
      | 'motion'
      | 'style'
    >
  >
  dir?: 'ltr' | 'rtl'
}

export interface PanelsPageApi {
  mount: (options: PanelsPageOptions) => Promise<void>
  write: (path: string, content: string) => Promise<void>
  remove: (path: string) => Promise<void>
  paths: () => Promise<string[]>
  /** What the chat said to keep. */
  kept: () => { historyWidth?: number | null; filesWidth?: number | null; folders?: object }
}

/** A 64×48 picture. */
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAEAAAAAwCAIAAAAuKetIAAAAYklEQVR42u3PQQkAAAgEsItgEPtXsoLgXwYrsEy9FgEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBgcMCxSm3jdbqyeEAAAAASUVORK5CYII='

addStyles(styles)

let root: Root | undefined
let vfs = new VirtualFileSystem({ memory: true })
let kept: ReturnType<PanelsPageApi['kept']> = {}

const write = async (path: string, content: string) => {
  if (path.endsWith('.png'))
    await vfs.write(path, content || PNG, { mimeType: 'image/png', encoding: 'base64' })
  else await vfs.write(path, content)
}

const Page = ({ options }: { options: PanelsPageOptions }) => {
  const config = useMemo(() => ({ model: scriptedModel(() => ({ text: 'the answer' })).model }), [])
  const agent = useAgent(config)
  return createElement(AgentChat, {
    controller: agent,
    history: true,
    files: vfs,
    defaultHistoryOpen: true,
    defaultFilesOpen: true,
    speech: false,
    ...options.chat,
    onHistoryWidthChange: (width: number | null) => {
      kept.historyWidth = width
    },
    onFilesWidthChange: (width: number | null) => {
      kept.filesWidth = width
    },
    onOpenFoldersChange: (folders: Record<string, boolean>) => {
      kept.folders = folders
    },
  } as AgentChatProps)
}

const api: PanelsPageApi = {
  mount: async (options) => {
    root?.unmount()
    vfs = new VirtualFileSystem({ memory: true })
    kept = {}
    for (const [path, content] of Object.entries(options.files ?? {})) await write(path, content)
    const host = mountPoint('chat')
    host.className = 'awr-theme'
    host.style.height = '100vh'
    host.dir = options.dir ?? 'ltr'
    document.body.style.margin = '0'
    document.getElementById('status')!.hidden = true
    root = createRoot(host)
    root.render(createElement(Page, { options }))
  },
  write,
  remove: async (path) => {
    await vfs.delete(path)
  },
  paths: async () => (await vfs.list()).map((f) => f.path),
  kept: () => kept,
}

;(window as unknown as { panelsPage: PanelsPageApi }).panelsPage = api
document.getElementById('status')!.textContent = 'ready'
