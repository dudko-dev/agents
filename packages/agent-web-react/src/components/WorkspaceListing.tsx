import { createContext, useContext, useMemo } from 'react'
import type { ReactNode } from 'react'
import type { VirtualFileInfo, VirtualFileSystem } from '@dudko.dev/agent-web'
import { useVirtualFiles } from '../hooks/use-virtual-files.js'
import type { FileChipsProps, HtmlPreviewOptions } from './FileChips.js'

/** What the chips of a transcript need of the workspace: its files, and whether they are known. */
export interface WorkspaceListing {
  files: VirtualFileInfo[]
  loading: boolean
}

/** How a file of the transcript is previewed: the chips' settings, for a link in an answer too. */
export interface WorkspacePreviewSettings {
  htmlPreview?: HtmlPreviewOptions | false
  renderFileContent?: FileChipsProps['renderFileContent']
}

const WorkspaceListingContext = createContext<
  | { vfs: VirtualFileSystem; listing: WorkspaceListing; preview: WorkspacePreviewSettings }
  | undefined
>(undefined)

/**
 * ONE live listing of `files` for every chip under it (`<MessageList>`): a workspace change is one
 * `list`, not one per answer that has chips - an answer that names a path, a chat of a hundred
 * answers, a run writing fifty files. Without `files`, nothing is listed.
 */
export const WorkspaceListingProvider = ({
  files,
  htmlPreview,
  renderFileContent,
  children,
}: {
  files?: VirtualFileSystem
  children: ReactNode
} & WorkspacePreviewSettings) => {
  const live = useVirtualFiles(files)
  const value = useMemo(
    () =>
      files
        ? {
            vfs: files,
            listing: { files: live.files, loading: live.loading },
            preview: { htmlPreview, renderFileContent },
          }
        : undefined,
    [files, live.files, live.loading, htmlPreview, renderFileContent],
  )
  return (
    <WorkspaceListingContext.Provider value={value}>{children}</WorkspaceListingContext.Provider>
  )
}

/**
 * The listing of `vfs`: the provider's when it lists the same file system, else one of this
 * component's own (a `<FileChips>` used on its own).
 */
export const useWorkspaceListing = (vfs: VirtualFileSystem | undefined): WorkspaceListing => {
  const shared = useContext(WorkspaceListingContext)
  const fromShared = shared !== undefined && vfs !== undefined && shared.vfs === vfs
  const own = useVirtualFiles(fromShared ? undefined : vfs)
  return fromShared ? shared.listing : own
}

/**
 * The workspace of the transcript this is drawn in (`<MessageList files>`, while it lists it for
 * its chips) and how its files are previewed - `undefined` outside one.
 */
export const useTranscriptWorkspace = ():
  { vfs: VirtualFileSystem; preview: WorkspacePreviewSettings } | undefined => {
  const shared = useContext(WorkspaceListingContext)
  return shared ? { vfs: shared.vfs, preview: shared.preview } : undefined
}
