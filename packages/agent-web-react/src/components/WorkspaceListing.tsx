import { createContext, useContext, useMemo } from 'react'
import type { ReactNode } from 'react'
import type { VirtualFileInfo, VirtualFileSystem } from '@dudko.dev/agent-web'
import { useVirtualFiles } from '../hooks/use-virtual-files.js'
import type { FileChipsProps, HtmlPreviewOptions } from './FileChips.js'

/** What the chips of a transcript need of the workspace: its files, and whether they are known. */
export interface WorkspaceListing {
  files: VirtualFileInfo[]
  /** The same files by path: one map per listing, for every chip and link that looks one up. */
  byPath: ReadonlyMap<string, VirtualFileInfo>
  loading: boolean
}

/** How a file of the transcript is previewed: the chips' settings, for a link in an answer too. */
export interface WorkspacePreviewSettings {
  htmlPreview?: HtmlPreviewOptions | false
  renderFileContent?: FileChipsProps['renderFileContent']
}

const WorkspaceListingContext = createContext<
  { vfs: VirtualFileSystem; listing: WorkspaceListing } | undefined
>(undefined)

/**
 * The preview settings, apart from the listing: a host passes `renderFileContent` as a new
 * function each render (the app re-renders with every piece of a streamed answer), and with it in
 * the listing's value every chip and every link of the transcript would render again with each
 * piece. Only an OPEN preview reads this.
 */
const WorkspacePreviewContext = createContext<WorkspacePreviewSettings | undefined>(undefined)

const byPathOf = (files: VirtualFileInfo[]): ReadonlyMap<string, VirtualFileInfo> =>
  new Map(files.map((f) => [f.path, f]))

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
  const byPath = useMemo(() => byPathOf(live.files), [live.files])
  const value = useMemo(
    () =>
      files
        ? { vfs: files, listing: { files: live.files, byPath, loading: live.loading } }
        : undefined,
    [files, live.files, byPath, live.loading],
  )
  const preview = useMemo(
    () => (files ? { htmlPreview, renderFileContent } : undefined),
    [files, htmlPreview, renderFileContent],
  )
  return (
    <WorkspaceListingContext.Provider value={value}>
      <WorkspacePreviewContext.Provider value={preview}>
        {children}
      </WorkspacePreviewContext.Provider>
    </WorkspaceListingContext.Provider>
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
  const ownByPath = useMemo(() => byPathOf(own.files), [own.files])
  const ownListing = useMemo(
    () => ({ files: own.files, byPath: ownByPath, loading: own.loading }),
    [own.files, ownByPath, own.loading],
  )
  return fromShared ? shared.listing : ownListing
}

/**
 * The workspace of the transcript this is drawn in (`<MessageList files>`, while it lists it for
 * its chips) - `undefined` outside one.
 */
export const useTranscriptWorkspace = (): VirtualFileSystem | undefined =>
  useContext(WorkspaceListingContext)?.vfs

/** How the transcript previews its files (`htmlPreview`, `renderFileContent`), if inside one. */
export const useTranscriptPreview = (): WorkspacePreviewSettings | undefined =>
  useContext(WorkspacePreviewContext)
