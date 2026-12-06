// "Delete all files": the workspace on this device emptied in one go. The workspace is ONE for the
// whole Studio in this browser (`agent-studio-files`, namespace `studio`): every pipeline's runs
// write into it, so the action and its question name the browser, not a pipeline. Only the
// workspace's own files go - the core's `clear()` is per namespace - never the pipelines, their
// versions, the runs or the files each run kept after its steps (`agent-studio-local`), the keys
// (`agent-studio`) or the model.
import type { VirtualFileSystem } from '@dudko.dev/agent-web'
import { formatSize } from './file-tree.ts'

export interface FilesTotal {
  count: number
  bytes: number
}

/** How many files and how large, together. */
export const filesTotal = (files: readonly { size: number }[]): FilesTotal => ({
  count: files.length,
  bytes: files.reduce((sum, f) => sum + (f.size || 0), 0),
})

const filesWord = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`

/** The question asked before deleting: how many files, how large, where, and what stays. */
export const clearQuestion = (
  total: FilesTotal,
): { title: string; body: string; stays: string; confirm: string } => ({
  title: 'Delete all files in this browser?',
  body: `All ${filesWord(total.count)} (${formatSize(total.bytes)}) of the workspace on this device are deleted. It is one workspace for every pipeline in this browser, and it cannot be undone.`,
  stays:
    'Your pipelines, their versions, the runs and the files each run kept after its steps stay, as do your keys and the model.',
  confirm: `Delete ${filesWord(total.count)}`,
})

/** Empty the workspace (its namespace only); what was deleted. */
export const clearWorkspace = async (
  vfs: Pick<VirtualFileSystem, 'list' | 'clear'>,
): Promise<FilesTotal> => {
  const total = filesTotal(await vfs.list('/'))
  await vfs.clear()
  return total
}
