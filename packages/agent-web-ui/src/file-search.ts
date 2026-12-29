/**
 * Search over the workspace (the core's `VirtualFileSystem`), on this device: the paths, then the
 * text of the files that hold text, one file read at a time. A binary file is found by its name
 * only, and so is a text above the size bound.
 */
import type { VirtualFile, VirtualFileInfo } from '@dudko.dev/agent-web'
import { turnTaker, SearchUnreadError } from './chat-search.js'
import { findTerms, searchTerms, snippetOf, type SearchSnippet, type TextRange } from './search.js'

/** A file that holds what was looked for. */
export interface FileSearchHit {
  path: string
  /** `'name'`: every word is in the path. `'text'`: found with what the file holds. */
  found: 'name' | 'text'
  /** What to mark in `path`. */
  pathRanges: TextRange[]
  /** `'text'`: the line of the file around the first match. */
  snippet?: SearchSnippet
}

/**
 * A search of your own: what `<FilesPanel search>` and `<AgentChat fileSearch>` take. The hits as
 * they come (an async generator) or all at once; end early when `signal` aborts.
 */
export type FileSearchProvider = (
  query: string,
  signal: AbortSignal,
) => AsyncIterable<FileSearchHit> | Promise<readonly FileSearchHit[]>

/** What a search reads of a file system. */
export interface FileSearchSource {
  list(prefix?: string): Promise<VirtualFileInfo[]>
  read(path: string): Promise<VirtualFile | undefined>
}

/** The largest text file whose content is searched (bytes). */
export const SEARCH_FILE_MAX_BYTES = 1024 * 1024

export interface SearchFilesOptions {
  /** Only paths under this prefix (default '/'). */
  prefix?: string
  /** The largest file whose text is read (default `SEARCH_FILE_MAX_BYTES`). */
  maxBytes?: number
}

/**
 * The files that hold every word of `query`: first those whose path does, then those found with
 * their text, each group in the order of the list. Stops when `signal` aborts; throws
 * `SearchUnreadError` at the end when something could not be read.
 */
export async function* searchFiles(
  files: FileSearchSource,
  query: string,
  signal: AbortSignal,
  { prefix = '/', maxBytes = SEARCH_FILE_MAX_BYTES }: SearchFilesOptions = {},
): AsyncGenerator<FileSearchHit, void, undefined> {
  const terms = searchTerms(query)
  if (!terms.length || signal.aborted) return
  let list: VirtualFileInfo[]
  try {
    list = await files.list(prefix)
  } catch (error) {
    throw new SearchUnreadError(0, error)
  }
  const rest: { path: string; pathRanges: TextRange[]; found: boolean[] }[] = []
  const turn = turnTaker()
  for (const file of list) {
    if (signal.aborted) return
    const name = findTerms(file.path, terms)
    if (name.found.every(Boolean)) {
      yield { path: file.path, found: 'name', pathRanges: name.ranges }
    } else if (file.encoding === 'utf8' && file.size <= maxBytes) {
      rest.push({ path: file.path, pathRanges: name.ranges, found: name.found })
    }
    await turn()
  }
  let unread = 0
  let cause: unknown
  for (const file of rest) {
    if (signal.aborted) return
    let hit: FileSearchHit | undefined
    try {
      const read = await files.read(file.path)
      // Deleted or rewritten as bytes since the list was read: nothing of it. A NUL is what no
      // text holds.
      if (read?.encoding === 'utf8' && !read.content.includes('\u0000')) {
        const text = findTerms(read.content, terms)
        if (text.ranges.length && terms.every((_, i) => text.found[i] || file.found[i])) {
          hit = {
            path: file.path,
            found: 'text',
            pathRanges: file.pathRanges,
            snippet: snippetOf(read.content, text.ranges),
          }
        }
      }
    } catch (error) {
      unread++
      cause = error
    }
    if (signal.aborted) return
    if (hit) yield hit
    await turn()
  }
  if (unread) throw new SearchUnreadError(unread, cause)
}
