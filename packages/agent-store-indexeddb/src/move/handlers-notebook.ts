// The stores whose records are read together: a lesson and the skill's own files are several
// records of the core's file system (`SKILL.md`, `.origin.json`, the files beside it) that the new
// store holds as ONE row; a voice is a clip (a `Blob`) that becomes a file of the catalogue.
//
// "Moved" here means: the row the old reader would have shown the person. A record the old reader
// skipped (a folder without a SKILL.md, a SKILL.md the core cannot parse, a lesson whose origin is
// not JSON, a second lesson of one name) is carried whole in `kv` (`legacy.<step>`), never dropped
// and never turned into a row that was not there.
import { base64ToBytes } from '../ports.ts'
import { sha256HexAsync } from '../sha256.ts'
import { asObject } from './backend.ts'
import { digestOf, plain, type Plain } from './canonical.ts'
import { keyOf } from './ids.ts'
import { Item, Target, kvPart, type Part } from './item.ts'
import {
  Handler,
  filePart,
  isObject,
  splitVfsKey,
  vfsFile,
  weigh,
  type Env,
  type PlainObject,
} from './handlers.ts'
import type { OldStore } from './source.ts'

/** A stored text file of a core file system: its text, or null (not there, not text). */
const textOf = async (store: OldStore | null, key: string): Promise<string | null> => {
  if (store === null) return null
  const file = vfsFile(await store.get(key))
  return file !== null && file.encoding === 'utf8' ? file.content : null
}

/** One row of `lessons` / `skills`: `<port>.put` of `json`, read back by `<port>.get`. */
const rowPart = (
  h: Handler,
  port: 'lessons' | 'skills',
  name: string,
  json: PlainObject,
): { part: Part; id: string } => {
  const k = keyOf(name)
  const backend = h.backend
  return {
    id: k.id,
    part: {
      target: new Target(port, k.id),
      digest: digestOf({ id: k.id, legacyKey: k.legacyKey ?? null, json }),
      apply: async () => {
        await backend.call(`${port}.put`, {
          id: k.id,
          json,
          ...(k.legacyKey === undefined ? {} : { legacyKey: k.legacyKey }),
        })
      },
      read: async () => {
        const row = asObject(await backend.call(`${port}.get`, { id: k.id }))
        if (row === null) return null
        return digestOf({ id: row.id, legacyKey: row.legacyKey ?? null, json: row.json })
      },
    },
  }
}

/** A lesson or a skill as the old reader had it, or why it had none. */
type Notebook =
  { ok: true; name: string; json: PlainObject; keys: string[] } | { ok: false; why: string }

// ---------------------------------------------------------------------------------------------
// agent-app-lessons / files: `/lessons/<folder>/SKILL.md`, `.origin.json`, `/undo/<name>.json`

/**
 * The assistant's lessons: the core's `VfsSkillStore` on a file system of its own. A lesson is its
 * `SKILL.md` (parsed by the core's `parseSkillMarkdown`, passed in) and the `.origin.json` beside
 * it - one row of `lessons`. What a lesson was before its last change (`/undo/<name>.json`, the
 * chat card's Undo) is a `kv` value of namespace `lesson-undo`.
 */
export class LessonsHandler extends Handler {
  static readonly UNDO_NAMESPACE = 'lesson-undo'
  static readonly DIR = '/lessons'

  readonly #store: OldStore | null
  /** The folder that owns each lesson name (the first valid one, by key: the old reader's `seen`). */
  #owner = new Map<string, string>()

  constructor(env: Env, step: string, store: OldStore | null) {
    super(env, step)
    this.#store = store
  }

  #key = (folder: string, file: string): string => `default:${LessonsHandler.DIR}/${folder}/${file}`

  async #lessonAt(folder: string): Promise<Notebook> {
    const parse = this.env.parseSkill
    if (!parse) return { ok: false, why: 'no reader of SKILL.md was given' }
    const mdKey = this.#key(folder, 'SKILL.md')
    const md = await textOf(this.#store, mdKey)
    if (md === null) return { ok: false, why: 'the SKILL.md is missing or is not text' }
    let skill: { name: string; description: string; content: string }
    try {
      skill = parse(md)
    } catch {
      return { ok: false, why: 'the SKILL.md is not a skill the core takes' }
    }
    const json: PlainObject = {
      name: skill.name,
      description: skill.description,
      content: skill.content,
    }
    const keys = [mdKey]
    const originKey = this.#key(folder, '.origin.json')
    const origin = await textOf(this.#store, originKey)
    if (origin !== null) {
      try {
        json.origin = plain(JSON.parse(origin))
      } catch {
        return { ok: false, why: 'the origin of the lesson is not JSON: the old reader skipped it' }
      }
      keys.push(originKey)
    } else if (this.#store !== null && (await this.#store.get(originKey)) !== undefined) {
      return { ok: false, why: 'the origin of the lesson is not text: the old reader skipped it' }
    }
    return { ok: true, name: skill.name, json, keys }
  }

  override async prepare(): Promise<void> {
    this.#owner = new Map()
    if (this.#store === null) return
    for (const key of await this.#store.keys()) {
      const m = typeof key === 'string' ? /^default:\/lessons\/([^/]+)\/SKILL\.md$/.exec(key) : null
      if (!m) continue
      const lesson = await this.#lessonAt(m[1]!)
      if (lesson.ok && !this.#owner.has(lesson.name)) this.#owner.set(lesson.name, m[1]!)
    }
  }

  async plan(key: IDBValidKey, value: unknown): Promise<Item> {
    const at = splitVfsKey(key)
    if (at === null || typeof key !== 'string') {
      return this.carry(key, value, 'the key has no file system namespace')
    }
    if (at.ns !== 'default') return this.carry(key, value, 'a file system namespace of no lesson')
    const undo = /^\/undo\/([^/]+)\.json$/.exec(at.path)
    if (undo) {
      const file = vfsFile(value)
      if (file === null || file.encoding !== 'utf8') {
        return this.carry(key, value, 'the undo record is not text')
      }
      let json: Plain
      try {
        json = plain(JSON.parse(file.content))
      } catch {
        return this.carry(key, value, 'the undo record is not JSON: the old reader skipped it')
      }
      return new Item(
        'migrated',
        [kvPart(this.backend, LessonsHandler.UNDO_NAMESPACE, undo[1]!, json)],
        { bytes: weigh(json) },
      )
    }
    const m = /^\/lessons\/([^/]+)\/(SKILL\.md|\.origin\.json)$/.exec(at.path)
    if (!m) return this.carry(key, value, 'a file that is no part of a lesson')
    const lesson = await this.#lessonAt(m[1]!)
    if (!lesson.ok) return this.carry(key, value, lesson.why)
    if (this.#owner.get(lesson.name) !== m[1]) {
      return this.carry(
        key,
        value,
        'another lesson of this name comes first: the old reader skipped this one',
      )
    }
    // The origin is part of the lesson's row; the row is the SKILL.md's.
    if (m[2] !== 'SKILL.md') {
      return new Item('migrated', [], { bytes: weigh(value), partOf: this.#key(m[1]!, 'SKILL.md') })
    }
    const { part } = rowPart(this, 'lessons', lesson.name, lesson.json)
    return new Item('migrated', [part], { bytes: weigh(lesson.json) })
  }
}

// ---------------------------------------------------------------------------------------------
// agent-app-skills / files: `/<name>/SKILL.md` and the skill's text files beside it

/**
 * The person's own skills: one folder per skill, `SKILL.md` and its text files. A skill is one row
 * of `skills`, its files in the row (`files: [{ path, content }]`, as the core's `Skill` has them).
 */
export class SkillsHandler extends Handler {
  readonly #store: OldStore | null
  /** The keys of each folder's files, in key order. */
  #folders = new Map<string, string[]>()

  constructor(env: Env, step: string, store: OldStore | null) {
    super(env, step)
    this.#store = store
  }

  override async prepare(): Promise<void> {
    this.#folders = new Map()
    if (this.#store === null) return
    for (const key of await this.#store.keys()) {
      const at = splitVfsKey(key)
      if (at === null || typeof key !== 'string' || at.ns !== 'default') continue
      const m = /^\/([^/]+)\/(.+)$/.exec(at.path)
      if (!m) continue
      const list = this.#folders.get(m[1]!) ?? []
      list.push(key)
      this.#folders.set(m[1]!, list)
    }
  }

  async #skillAt(folder: string): Promise<Notebook> {
    const parse = this.env.parseSkill
    if (!parse) return { ok: false, why: 'no reader of SKILL.md was given' }
    const mdKey = `default:/${folder}/SKILL.md`
    const md = await textOf(this.#store, mdKey)
    if (md === null) return { ok: false, why: 'the SKILL.md is missing or is not text' }
    const files: { path: string; content: string }[] = []
    const keys = [mdKey]
    for (const key of this.#folders.get(folder) ?? []) {
      if (key === mdKey) continue
      const text = await textOf(this.#store, key)
      // Only text files are the skill's: any other is not offered by the old reader.
      if (text === null) continue
      files.push({ path: key.slice(`default:/${folder}/`.length), content: text })
      keys.push(key)
    }
    let skill: { name: string; description: string; content: string }
    try {
      skill = parse(md, files)
    } catch {
      return { ok: false, why: 'the SKILL.md is not a skill the core takes' }
    }
    if (skill.name !== folder) {
      return { ok: false, why: 'the skill is not named as its folder: the old reader skipped it' }
    }
    const json: PlainObject = {
      name: skill.name,
      description: skill.description,
      content: skill.content,
      ...(files.length > 0 ? { files } : {}),
    }
    return { ok: true, name: skill.name, json, keys }
  }

  async plan(key: IDBValidKey, value: unknown): Promise<Item> {
    const at = splitVfsKey(key)
    if (at === null || typeof key !== 'string') {
      return this.carry(key, value, 'the key has no file system namespace')
    }
    if (at.ns !== 'default') return this.carry(key, value, 'a file system namespace of no skill')
    const m = /^\/([^/]+)\/(.+)$/.exec(at.path)
    if (!m) return this.carry(key, value, 'a file outside any skill folder')
    const skill = await this.#skillAt(m[1]!)
    if (!skill.ok) return this.carry(key, value, skill.why)
    if (!skill.keys.includes(key)) {
      return this.carry(key, value, 'a file that is not text: not offered by the old reader')
    }
    // The files are part of the skill's row; the row is the SKILL.md's.
    if (m[2] !== 'SKILL.md') {
      return new Item('migrated', [], { bytes: weigh(value), partOf: `default:/${m[1]}/SKILL.md` })
    }
    const { part } = rowPart(this, 'skills', skill.name, skill.json)
    return new Item('migrated', [part], { bytes: weigh(skill.json) })
  }
}

// ---------------------------------------------------------------------------------------------
// agent-app-voices / clips: `{ name, clip: Blob, savedAt }`

/**
 * The clips of the person's own voices: a file of the catalogue, namespace `voices`, the voice's
 * name as the path, the bytes of the clip as its content, its type as the mime. When it was saved
 * (`savedAt`) is not read by the app: it stays beside the file.
 */
export class VoicesHandler extends Handler {
  static readonly NAMESPACE = 'voices'

  async plan(key: IDBValidKey, value: unknown): Promise<Item> {
    if (typeof key !== 'string') return this.carry(key, value, 'the key is not text')
    const raw = plain(value)
    const clip = isObject(raw) ? raw.clip : undefined
    if (!isObject(raw) || !isObject(clip) || typeof clip['@Blob'] !== 'string') {
      return this.carry(key, value, 'the record holds no clip: the old reader skipped it')
    }
    const bytes = base64ToBytes(clip['@Blob'])
    if (bytes === null) return this.carry(key, value, 'the clip cannot be read')
    const rest: PlainObject = { ...raw }
    delete rest.clip
    if (rest.name === key) delete rest.name
    const type = typeof clip.type === 'string' && clip.type !== '' ? clip.type : null
    const extra = Object.keys(clip).filter((n) => n !== '@Blob' && n !== 'type')
    if (extra.length > 0) rest['@clip'] = Object.fromEntries(extra.map((n) => [n, clip[n]!]))
    return filePart(this, key, {
      ns: VoicesHandler.NAMESPACE,
      path: key,
      mime: type,
      encoding: 'base64',
      bytes,
      sha: await sha256HexAsync(bytes),
      rest,
    })
  }
}
