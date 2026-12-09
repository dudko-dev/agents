// Where the package's data lives, and the loaders for it.
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { IScenario } from './conformance.ts'

export const PACKAGE_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
export const SPEC_DIR = join(PACKAGE_ROOT, 'spec')
export const OPENAPI_PATH = join(SPEC_DIR, 'openapi.yaml')
export const EVENTS_SCHEMA_PATH = join(SPEC_DIR, 'events.schema.json')
export const SCENARIOS_DIR = join(PACKAGE_ROOT, 'conformance', 'scenarios')
export const TRACES_DIR = join(PACKAGE_ROOT, 'conformance', 'client-traces')

// Every scenario, in file order (`NN-name.json`).
export const loadScenarios = (dir = SCENARIOS_DIR): IScenario[] =>
  readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as IScenario)
