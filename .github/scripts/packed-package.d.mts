export interface Packed {
  /** The unpacked package, on disk until `remove()`. */
  root: string
  /** Paths inside the package, with `/`. */
  files: string[]
  manifest: any
  tarball: string
  /** The tarball's size in bytes. */
  size: number
  remove(): void
}
export function privatePackages(root?: string): string[]
export function pack(dir: string): Packed
export function specifiersOf(code: string): string[]
export function packedProblems(packed: Packed, hidden?: string[]): string[]
