// The backup format's schema (spec/backup.schema.json) as validators and limits - the shapes every
// app shares; what a setting or an address means stays in the apps. Ajv's JSON Schema 2020-12
// validator, as the rest of the package.
import { readFileSync } from 'node:fs'
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js'
import type { IZipLimits } from '../reference/zip.ts'
import { BACKUP_SCHEMA_PATH } from './paths.ts'

export interface IBackupLimits extends IZipLimits {
  maxNameBytes: number
  maxEntryBytes: number
}

export interface IBackupSchema {
  'x-format': string
  'x-version': number
  'x-readable': {
    format: string
    versions: number[]
    kind: 'shared' | 'web' | 'flutter'
    app?: string
  }[]
  'x-limits': IBackupLimits
  $defs: Record<string, unknown>
}

export const loadBackupSchema = (text?: string): IBackupSchema =>
  JSON.parse(text ?? readFileSync(BACKUP_SCHEMA_PATH, 'utf8')) as IBackupSchema

export const BACKUP_SCHEMA = loadBackupSchema()
export const BACKUP_FORMAT = BACKUP_SCHEMA['x-format']
export const BACKUP_VERSION = BACKUP_SCHEMA['x-version']
export const BACKUP_LIMITS: IBackupLimits = BACKUP_SCHEMA['x-limits']

// The two formats the apps wrote before the shared one (read forever, never written).
export const WEB_FORMAT = 'agent.dudko.dev/app-backup'
export const FLUTTER_FORMAT = 'agent.dudko.dev/flutter-demo-backup'

// `keys.enc.json`'s format of a backup format.
export const keysFormatOf = (backupFormat: string): string => `${backupFormat}/keys`

export type BackupDef =
  | 'Manifest'
  | 'WebManifest'
  | 'FlutterManifest'
  | 'AppSection'
  | 'ChatRecord'
  | 'OldChatRecord'
  | 'SkillRecord'
  | 'McpRecord'
  | 'FactRecord'
  | 'LessonRecord'
  | 'FileEntry'
  | 'KeysEnvelope'
  | 'KeysPlain'
  | 'WebKeysPlain'

export interface IBackupValidators {
  // Why this value is not that shape of the schema (empty: it is).
  check: (def: BackupDef, value: unknown) => string[]
}

export const createBackupValidators = (
  schema: IBackupSchema = BACKUP_SCHEMA,
): IBackupValidators => {
  const ajv = new Ajv2020({ strict: false, allErrors: false, validateFormats: false })
  ajv.addSchema(schema, 'backup.schema.json')
  const compiled = new Map<string, ValidateFunction>()
  return {
    check: (def, value) => {
      let validate = compiled.get(def)
      if (!validate) {
        validate = ajv.compile({ $ref: `backup.schema.json#/$defs/${def}` })
        compiled.set(def, validate)
      }
      if (validate(value)) return []
      return (validate.errors ?? []).map(
        (e) => `${e.instancePath || '/'} ${e.message ?? 'is wrong'}`,
      )
    },
  }
}
