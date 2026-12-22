// The person's skills and the assistant's lessons on the storage ports. To the app each is a file
// system of its own (`SkillsStore`; `LessonsStore` over the core's `VfsSkillStore`), to the ports
// each is rows (`skills`, `lessons`: one per skill or lesson; what a lesson was before its last
// change is a `kv` value of `lesson-undo`). So these are `VfsStore`s that show the rows as the
// files those classes write and read - the classes and their rules are used as they are - with the
// mapping of the move of the previous release's data.
//
// A row holds what its files say, not their text: `SKILL.md` is written back from the row's name,
// description and content, `.origin.json` from its origin. Only the files a skill or a lesson is
// made of can be written; what is different is listed in the pull request.
import { parseSkillMarkdown, type VfsStore, type VirtualFile } from '@dudko.dev/agent-web'
import { encodeStored, unplain } from '@dudko.dev/agent-store-indexeddb'
import { splitKey, turnsOf } from './files.ts'
import {
  asObject,
  keyOf,
  locked,
  readAllPages,
  type PlainObject,
  type PortBackend,
} from './ports.ts'

export interface PortNotebookOptions {
  /** The name the tabs share the store under: of the `files` and `skills` notices, and the locks. */
  dbName?: string
}

/** A skill or a lesson as its row holds it. */
interface Entry {
  name?: string
  description?: string
  content?: string
  origin?: unknown
  files?: { path: string; content: string }[]
}

interface Row {
  folder: string
  entry: Entry
  updatedAt: number
}

/** The `SKILL.md` of a row, in the form the core's `VfsSkillStore` writes. */
const markdownOf = (e: Required<Pick<Entry, 'name' | 'description' | 'content'>>): string =>
  `---\nname: ${e.name}\ndescription: ${JSON.stringify(e.description)}\n---\n\n${e.content.trim()}\n`

const textFile = (
  path: string,
  content: string,
  mimeType: string,
  updatedAt: number,
): VirtualFile => ({
  path,
  content,
  encoding: 'utf8',
  mimeType,
  size: new TextEncoder().encode(content).length,
  updatedAt,
})

abstract class RowFiles implements VfsStore {
  readonly dbName?: string
  protected readonly backend: PortBackend
  private readonly table: 'skills' | 'lessons'
  /** The directory the rows' folders are in: '' or `/lessons`. */
  private readonly dir: string

  constructor(
    backend: PortBackend,
    table: 'skills' | 'lessons',
    dir: string,
    options: PortNotebookOptions,
  ) {
    this.backend = backend
    this.table = table
    this.dir = dir
    if (options.dbName !== undefined) this.dbName = options.dbName
  }

  /** The files of a row, by their names inside its folder. */
  protected abstract filesOf(entry: Entry): { file: string; content: string; mime: string }[]
  /** The row once `file` is written (`content`) or deleted (undefined); null: no row is left. */
  protected abstract change(
    entry: Entry | undefined,
    folder: string,
    file: string,
    content: string | undefined,
  ): Entry | null

  /** Files of this store that are no part of a row (an undo record), when `path` is one. */
  protected other(_path: string):
    | {
        get(): Promise<VirtualFile | undefined>
        put(content: string): Promise<void>
        delete(): Promise<void>
      }
    | undefined {
    return undefined
  }
  protected async others(): Promise<VirtualFile[]> {
    return []
  }

  /** The Web Lock the changes of one row take turns by. */
  protected lockOf(id: string): string {
    return `agent-store:${this.dbName ?? ''}:${this.table}:${id}`
  }

  private at(path: string): { folder: string; file: string } | undefined {
    if (!path.startsWith(`${this.dir}/`)) return undefined
    const rest = path.slice(this.dir.length + 1)
    const slash = rest.indexOf('/')
    if (slash <= 0 || slash === rest.length - 1) return undefined
    return { folder: rest.slice(0, slash), file: rest.slice(slash + 1) }
  }

  private rowOf(record: PlainObject): Row {
    return {
      folder: typeof record.legacyKey === 'string' ? record.legacyKey : String(record.id),
      entry: (asObject(unplain(record.json)) ?? {}) as Entry,
      updatedAt: Number(record.updatedAt),
    }
  }

  private async row(folder: string): Promise<Row | undefined> {
    const record = asObject(await this.backend.call(`${this.table}.get`, { id: keyOf(folder).id }))
    return record ? this.rowOf(record) : undefined
  }

  private fileAt(row: Row, file: string): VirtualFile | undefined {
    const found = this.filesOf(row.entry).find((f) => f.file === file)
    return (
      found &&
      textFile(`${this.dir}/${row.folder}/${file}`, found.content, found.mime, row.updatedAt)
    )
  }

  async get(key: string): Promise<VirtualFile | undefined> {
    const k = splitKey(key)
    if (k?.vfs !== 'default') return undefined
    return turnsOf(this.backend).read(async () => {
      const other = this.other(k.path)
      if (other) return other.get()
      const at = this.at(k.path)
      if (!at) return undefined
      const row = await this.row(at.folder)
      return row && this.fileAt(row, at.file)
    })
  }

  private async write(path: string, content: string | undefined): Promise<void> {
    const other = this.other(path)
    if (other) return content === undefined ? other.delete() : other.put(content)
    const at = this.at(path)
    if (!at) {
      if (content === undefined) return
      throw new Error(`not a file of ${this.table}: ${path}`)
    }
    const key = keyOf(at.folder)
    await locked(this.lockOf(key.id), async () => {
      const row = await this.row(at.folder)
      if (content === undefined && !row) return
      const entry = this.change(row?.entry, at.folder, at.file, content)
      if (entry === null) await this.backend.call(`${this.table}.delete`, { id: key.id })
      else {
        await this.backend.call(`${this.table}.put`, {
          id: key.id,
          ...(key.legacyKey === undefined ? {} : { legacyKey: key.legacyKey }),
          json: await encodeStored(entry),
        })
      }
    })
  }

  async put(key: string, file: VirtualFile): Promise<void> {
    const k = splitKey(key)
    if (k?.vfs !== 'default' || file.encoding !== 'utf8') {
      throw new Error(`not a file of ${this.table}: ${key}`)
    }
    const { content } = file
    await turnsOf(this.backend).write(() => this.write(k.path, content))
  }

  async delete(key: string): Promise<void> {
    const k = splitKey(key)
    if (k?.vfs !== 'default') return
    await turnsOf(this.backend).write(() => this.write(k.path, undefined))
  }

  async all(prefix: string): Promise<VirtualFile[]> {
    const k = splitKey(prefix)
    if (k?.vfs !== 'default') return []
    return turnsOf(this.backend).read(async () => {
      const out = await this.others()
      for (const record of await readAllPages(this.backend, `${this.table}.list`, {})) {
        const row = this.rowOf(record)
        for (const f of this.filesOf(row.entry)) out.push(this.fileAt(row, f.file)!)
      }
      return out.filter((f) => f.path.startsWith(k.path))
    })
  }
}

/** `SKILL.md` read back into a row: the name is the folder's. */
const parsed = (folder: string, content: string) => {
  const skill = parseSkillMarkdown(content)
  if (skill.name !== folder) throw new Error(`the skill "${skill.name}" is not in its folder`)
  return { name: skill.name, description: skill.description, content: skill.content }
}

// A row with no text to write makes no `SKILL.md`: a damaged one must not fail every listing.
const skillMd = (e: Entry) =>
  e.name === undefined || typeof e.content !== 'string'
    ? []
    : [
        {
          file: 'SKILL.md',
          content: markdownOf(e as Required<Pick<Entry, 'name' | 'description' | 'content'>>),
          mime: 'text/markdown',
        },
      ]

/** The person's own skills: `/<name>/SKILL.md` and the skill's text files beside it. */
export class PortSkillFiles extends RowFiles {
  constructor(backend: PortBackend, options: PortNotebookOptions = {}) {
    super(backend, 'skills', '', options)
  }

  protected filesOf(entry: Entry) {
    return [
      ...skillMd(entry),
      ...(entry.files ?? []).map((f) => ({ file: f.path, content: f.content, mime: 'text/plain' })),
    ]
  }

  protected change(
    entry: Entry | undefined,
    folder: string,
    file: string,
    content: string | undefined,
  ): Entry | null {
    let { files = [], ...head } = entry ?? {}
    if (file === 'SKILL.md') head = content === undefined ? {} : parsed(folder, content)
    else {
      files = files.filter((f) => f.path !== file)
      if (content !== undefined) files.push({ path: file, content })
      files.sort((a, b) => (a.path < b.path ? -1 : 1))
    }
    if (head.name === undefined && files.length === 0) return null
    return { ...head, ...(files.length > 0 ? { files } : {}) }
  }
}

const UNDO = 'lesson-undo'

/**
 * The lessons: `/lessons/<name>/SKILL.md` and its `.origin.json`, and `/undo/<name>.json` - what a
 * lesson was before its last change.
 */
export class PortLessonFiles extends RowFiles {
  constructor(backend: PortBackend, options: PortNotebookOptions = {}) {
    super(backend, 'lessons', '/lessons', options)
  }

  /**
   * Every lesson's row and every Undo record, by listing them: a row that makes no file (damaged,
   * or written by something else) is in no listing of files, and "Forget everything" means it too.
   * Skills are not touched.
   */
  async clear(): Promise<void> {
    await turnsOf(this.backend).write(async () => {
      for (const record of await readAllPages(this.backend, 'lessons.list', {})) {
        const id = String(record.id)
        await locked(this.lockOf(id), () => this.backend.call('lessons.delete', { id }))
      }
      for (const item of await readAllPages(this.backend, 'kv.list', { ns: UNDO })) {
        await this.backend.call('kv.delete', { ns: UNDO, key: item.key })
      }
    })
  }

  protected filesOf(entry: Entry) {
    return [
      ...skillMd(entry),
      ...(entry.origin === undefined
        ? []
        : [
            {
              file: '.origin.json',
              content: JSON.stringify(entry.origin, null, 2),
              mime: 'application/json',
            },
          ]),
    ]
  }

  protected change(
    entry: Entry | undefined,
    folder: string,
    file: string,
    content: string | undefined,
  ): Entry | null {
    if (file === 'SKILL.md') {
      // A lesson is its `SKILL.md`: the origin goes with it.
      if (content === undefined) return null
      return { ...entry, ...parsed(folder, content) }
    }
    if (file !== '.origin.json' || !entry) {
      throw new Error(`not a file of a lesson: ${folder}/${file}`)
    }
    const { origin: _had, ...rest } = entry
    return content === undefined ? rest : { ...rest, origin: JSON.parse(content) }
  }

  private undoFile(item: PlainObject): VirtualFile {
    const name = typeof item.legacyKey === 'string' ? item.legacyKey : String(item.key)
    return textFile(
      `/undo/${name}.json`,
      JSON.stringify(unplain(item.json)),
      'application/json',
      Number(item.updatedAt),
    )
  }

  protected override other(path: string) {
    const name = /^\/undo\/([^/]+)\.json$/.exec(path)?.[1]
    if (name === undefined) return undefined
    const key = keyOf(name)
    const where = { ns: UNDO, key: key.id }
    return {
      get: async () => {
        const item = asObject(await this.backend.call('kv.get', where))
        const file = item ? this.undoFile(item) : undefined
        return file?.path === path ? file : undefined
      },
      put: async (content: string) => {
        await this.backend.call('kv.put', {
          ...where,
          ...(key.legacyKey === undefined ? {} : { legacyKey: key.legacyKey }),
          json: await encodeStored(JSON.parse(content)),
        })
      },
      delete: async () => {
        await this.backend.call('kv.delete', where)
      },
    }
  }

  protected override async others(): Promise<VirtualFile[]> {
    const items = await readAllPages(this.backend, 'kv.list', { ns: UNDO })
    return items.map((item) => this.undoFile(item))
  }
}
