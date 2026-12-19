// Old-format backups that the apps' own readers take and that a reader must not lose anything of
// (README "Backup", "Reading an old backup"): a Flutter chat whose messages have no id, a web
// chat whose message ids have a tab, a line feed or nothing in them, a web server's rules named by
// the tool, a name that is not in normal form. The apps' own writers do not make these, so they
// are made here (fixtures/backup/legacy), by the container's raw writer, in the old formats.
//
// Each case names the leniency of the reader that reads it (`fault`: the `LegacyFault` that turns
// it off) and what a reader answers; tests/backup-legacy.test.ts holds both, and that the mutant
// that is without the leniency answers otherwise.
import type { BackupErrorCode, LegacyFault } from '../reference/backup.ts'
import { craftZip, type ICraftEntry } from './zip-craft.ts'
import { FLUTTER_FORMAT, WEB_FORMAT } from './backup-spec.ts'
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
    fault: 'messageIdGenerate',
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
