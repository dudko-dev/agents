// Where the storage contract's data lives, and the loaders for it.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PACKAGE_ROOT } from '../../src/package-root.ts'
import type { IStorageScenario } from './scenario.ts'

export const STORAGE_ROOT = join(PACKAGE_ROOT, 'storage')
export const MODEL_SCHEMA_PATH = join(STORAGE_ROOT, 'spec', 'model.schema.json')
export const PORTS_PATH = join(STORAGE_ROOT, 'spec', 'ports.json')
export const BACKUP_SCHEMA_PATH = join(STORAGE_ROOT, 'spec', 'backup.schema.json')
export const SCENARIOS_DIR = join(STORAGE_ROOT, 'scenarios')
export const FIXTURES_DIR = join(STORAGE_ROOT, 'fixtures')

// Every scenario, in file order (`NN-name.json`).
export const loadStorageScenarios = (dir = SCENARIOS_DIR): IStorageScenario[] =>
  readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as IStorageScenario)
