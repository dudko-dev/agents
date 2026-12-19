// Backups that a reader must not lose anything of (README "Backup", "Reading an old backup"): the
// old formats' - a Flutter chat whose messages have no id, a web chat whose message ids have a tab,
// a line feed or nothing in them, a web server's rules named by the tool, a name that is not in
// normal form - and a chat of any format that has one message id twice. The apps' own writers do
// not make these, so they are made here (fixtures/backup/legacy), by the container's raw writer,
// in the old formats (the shared one's by the writer and an edit of the chat's entry).
//
// Each case names the leniency of the reader that reads it (`fault`: the `LegacyFault` that turns
// it off) and what a reader answers; tests/backup-legacy.test.ts holds both, and that the mutant
// that is without the leniency answers otherwise.
import type { BackupErrorCode, LegacyFault } from '../reference/backup.ts'
import { writeBackup } from '../reference/backup.ts'
import { readZip } from '../reference/zip.ts'
import { craftZip, type ICraftEntry } from './zip-craft.ts'
import { BACKUP_LIMITS, FLUTTER_FORMAT, WEB_FORMAT } from './backup-spec.ts'
import { SAMPLE_APP_VERSION, SAMPLE_CREATED, SAMPLE_ID } from './backup-sample.ts'

export type LegacyExpect = 'read' | { error: BackupErrorCode; guard: string }

export interface ILegacyCase {
  name: string
  note: string
  fault: LegacyFault
  // The app whose reader is the one in the answer (a section of the other is skipped).
  app: 'web' | 'flutter'
  expect: LegacyExpect
  build: () => Uint8Array
}

const enc = (v: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(v))

const entry = (name: string, value: unknown): ICraftEntry => ({ name, data: enc(value) })

const webManifest = (chats: number, mcp: number): unknown => ({
  format: WEB_FORMAT,
  version: 3,
  id: SAMPLE_ID,
  created: SAMPLE_CREATED,
  app: { version: SAMPLE_APP_VERSION, settings: 5 },
  contents: {
    chats,
    settings: false,
    models: 0,
    skills: 0,
    mcp,
    facts: 0,
    lessons: 0,
    files: 0,
    keys: false,
  },
})
const flutterManifest = (chats: number): unknown => ({
  format: FLUTTER_FORMAT,
  version: 1,
  id: SAMPLE_ID,
  created: SAMPLE_CREATED,
  contents: {
    chats,
    settings: false,
    models: 0,
    skills: 0,
    mcp: 0,
    facts: 0,
    lessons: 0,
    files: 0,
    keys: false,
  },
})

const chat = (id: string, messages: unknown[], extra: object = {}): unknown => ({
  id,
  title: `Chat ${id}`,
  createdAt: 1796032800000,
  updatedAt: 1796115600000,
  messages,
  ...extra,
})
const say = (role: 'user' | 'assistant', content: string, id?: string): unknown => ({
  ...(id === undefined ? {} : { id }),
  role,
  content,
  pending: false,
})

const server = (name: string, toolPermissions: object): unknown => ({
  id: `mcp-${name}`,
  name,
  url: `https://${name}.example.test/mcp`,
  auth: 'none',
  headerNames: [],
  enabled: true,
  skills: false,
  apps: false,
  toolPermissions,
})

// The ids of the shared-format case: chat 1 finds its free names (`a~2` is a message's own id, so
// the second `a` is `a~3`, the third `a~4`); chat 2's ids are as long as an id may be (1024
// characters, the first of them two UTF-16 units), so the second is cut to make room.
export const LONG_ID = `\u{1f600}${'b'.repeat(1023)}`
const SHARED_IDS = {
  'chat-sh-0001': ['a', 'a', 'a~2', 'a'],
  'chat-sh-0002': [LONG_ID, LONG_ID],
} as const

// A backup of the shared format whose chats have ids twice. The writer refuses that, so it is
// written with ids that differ and the chats' entries are put back as they would have been.
const sharedWithRepeatedIds = (): Uint8Array => {
  const chats = Object.entries(SHARED_IDS).map(([id, list]) => ({
    id,
    title: `Chat ${id}`,
    createdAt: 1796032800000,
    contentAt: 1796115600000,
    messages: list.map((_, i) => ({
      id: `m${i}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `Message ${i + 1} of ${id}.`,
    })),
  }))
  const unique = writeBackup(
    { chats },
    { app: { name: 'web', version: SAMPLE_APP_VERSION }, id: SAMPLE_ID, created: SAMPLE_CREATED },
  )
  const files = readZip(unique, {
    limits: { ...BACKUP_LIMITS, maxFileBytes: BACKUP_LIMITS.maxEntryBytes },
  })
  return craftZip(
    files.map((f) => {
      const at = /^chats\/(\d+)\.json$/.exec(f.name)
      if (!at) return { name: f.name, data: f.bytes }
      const chat = JSON.parse(new TextDecoder().decode(f.bytes)) as {
        id: keyof typeof SHARED_IDS
        messages: { id: string }[]
      }
      chat.messages.forEach((m, i) => (m.id = SHARED_IDS[chat.id][i]!))
      return { name: f.name, data: enc(chat) }
    }),
  )
}

export const LEGACY_CASES: ILegacyCase[] = [
  {
    name: 'flutter-messages-without-ids',
    note: 'a Flutter chat whose messages 0 and 2 have no id (the Flutter reader takes that)',
    fault: 'messageIdGenerate',
    app: 'flutter',
    expect: 'read',
    build: () =>
      craftZip([
        entry('manifest.json', flutterManifest(1)),
        entry(
          'chats/1.json',
          chat('chat-fl-0001', [
            say('user', 'Plan two days in Lisbon.'),
            say('assistant', 'Day one: Alfama. Day two: Belém.', 'm2'),
            say('user', 'And Porto?'),
          ]),
        ),
      ]),
  },
  {
    name: 'flutter-message-id-used-twice',
    note: 'a Flutter chat whose three messages have one id (neither old reader checks it)',
    fault: 'messageIdRepeat',
    app: 'flutter',
    expect: 'read',
    build: () =>
      craftZip([
        entry('manifest.json', flutterManifest(1)),
        entry(
          'chats/1.json',
          chat('chat-fl-0002', [
            say('user', 'One.', 'm1'),
            say('assistant', 'Two.', 'm1'),
            say('user', 'Three.', 'm1'),
          ]),
        ),
      ]),
  },
  {
    name: 'web-message-ids-with-control-characters',
    note: 'a web chat whose message ids have a tab, nothing, a line feed, a carriage return; and one that meets an id another has',
    fault: 'messageIdMap',
    app: 'web',
    expect: 'read',
    build: () =>
      craftZip([
        entry('manifest.json', webManifest(2, 0)),
        entry(
          'chats/1.json',
          chat('chat-web-0001', [
            say('user', 'Tab.', 'a\tb'),
            say('assistant', 'Nothing.', ''),
            say('user', 'Line feed.', 'line\nfeed'),
            say('assistant', 'Carriage return.', 'cr\rid'),
            say('user', 'A percent sign is not a control character.', 'p%q'),
          ]),
        ),
        entry(
          'chats/2.json',
          chat('chat-web-0002', [say('user', 'Plain.', 'a%09b'), say('assistant', 'Tab.', 'a\tb')]),
        ),
      ]),
  },
  {
    name: 'shared-message-ids-repeated',
    note: 'a chat of the shared format with the id a, a, a~2, a (the first free names are taken), and one with two ids of 1024 characters (the first is outside the BMP)',
    fault: 'messageIdRepeat',
    app: 'web',
    expect: 'read',
    build: () => sharedWithRepeatedIds(),
  },
  {
    name: 'web-tool-rules-by-tool-name',
    note: 'a web server whose rules are named by the tool (one has a double underscore in it)',
    fault: 'mcpKeys',
    app: 'web',
    expect: 'read',
    build: () =>
      craftZip([
        entry('manifest.json', webManifest(0, 2)),
        entry('mcp.json', [
          server('maps', { show: 'allow', a__b: 'ask', delete_all: 'deny' }),
          server('docs', {}),
        ]),
      ]),
  },
  {
    name: 'web-entry-name-not-nfc',
    note: 'a web backup with a name that is not in normal form: read as its normal form (the web reader does), so it is a name no backup has',
    fault: 'nameNormalise',
    app: 'web',
    expect: { error: 'not_backup', guard: 'foreignEntry' },
    build: () =>
      craftZip([
        entry('manifest.json', webManifest(0, 0)),
        { name: 'e\u0301.txt', data: new TextEncoder().encode('x') },
      ]),
  },
]
