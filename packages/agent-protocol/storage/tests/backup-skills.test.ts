// A skill's name and the paths of its files in a backup follow the apps' rules (spec/backup.schema.json,
// `SkillRecord`): a name the apps' import would refuse, or a path that climbs out of the skill, is
// not a skill a reader takes. Held to a table of good and bad ones, to the apps' own rule while the
// apps have it, and - for each clause of the schema - to a mutant of the schema that lets the bad
// one in.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { createBackupValidators, loadBackupSchema } from '../src/backup-spec.ts'
import { BACKUP_SCHEMA_PATH, STORAGE_ROOT } from '../src/paths.ts'

const REPO_ROOT = join(STORAGE_ROOT, '..', '..', '..')

const validators = createBackupValidators()
const skill = (name: string, path = 'notes/a.md'): unknown => ({
  name,
  description: 'A skill.',
  content: 'Text.',
  files: [{ path, content: 'More.' }],
})
const problem = (v = validators, value: unknown): boolean =>
  v.check('SkillRecord', value).length > 0

const GOOD_NAMES = ['a', 'travel-plan', 'a1-b2-c3', '0-9', 'x'.repeat(64)]
const BAD_NAMES = [
  '',
  'Travel',
  'a--b',
  '-a',
  'a-',
  'a_b',
  'a b',
  'a.b',
  'é',
  'a\n',
  ' a',
  'x'.repeat(65),
]
const GOOD_PATHS = [
  'a.md',
  'notes/a.md',
  'a/b/c/d.md',
  'a b/c d.md',
  'é/ü.md',
  '.hidden',
  'a/.hidden/b',
  '...',
  'a/b..c',
  '.a/..b/c.',
  'x'.repeat(240),
]
const BAD_PATHS: [string, string][] = [
  ['', 'empty'],
  ['/a', 'a slash first'],
  ['a/', 'a slash last'],
  ['a//b', 'an empty segment'],
  ['.', 'a dot'],
  ['..', 'a dot dot'],
  ['./a', 'a dot first'],
  ['a/./b', 'a dot in the middle'],
  ['a/.', 'a dot last'],
  ['../a', 'a dot dot first'],
  ['a/../b', 'a dot dot in the middle'],
  ['a/..', 'a dot dot last'],
  ['a\\b', 'a backslash'],
  ['a\tb', 'a tab'],
  ['a\nb', 'a line feed'],
  ['a\u0000b', 'a NUL'],
  ['a\u001fb', 'U+001F'],
  ['a\u007fb', 'U+007F'],
  ['x'.repeat(241), 'longer than 240'],
]

test('a skill name is the apps rule: lower-case letters and digits in groups joined by one hyphen, at most 64', () => {
  for (const name of GOOD_NAMES) assert.equal(problem(validators, skill(name)), false, name)
  for (const name of BAD_NAMES)
    assert.equal(problem(validators, skill(name)), true, JSON.stringify(name))
})

test('the path of a skill file is relative to the skill, with no empty, "." or ".." segment, no backslash and no control character', () => {
  for (const path of GOOD_PATHS)
    assert.equal(problem(validators, skill('ok', path)), false, JSON.stringify(path))
  for (const [path, why] of BAD_PATHS)
    assert.equal(problem(validators, skill('ok', path)), true, `${JSON.stringify(path)}: ${why}`)
})

test('the rule is the one the apps check, while the apps have it', () => {
  const schema = JSON.parse(readFileSync(BACKUP_SCHEMA_PATH, 'utf8')) as {
    $defs: { SkillRecord: { properties: { name: { pattern: string; maxLength: number } } } }
  }
  const { pattern, maxLength } = schema.$defs.SkillRecord.properties.name
  const web = join(REPO_ROOT, 'apps/app/src/skills/import.ts')
  if (existsSync(web)) {
    const text = readFileSync(web, 'utf8')
    assert.ok(text.includes(`export const SKILL_NAME = /${pattern}/`), 'the web app rule moved')
    assert.ok(text.includes(`maxNameChars: ${maxLength},`), 'the web app limit moved')
  }
  const flutter = join(REPO_ROOT, 'apps/app-flutter/lib/skills/import.dart')
  if (existsSync(flutter)) {
    const text = readFileSync(flutter, 'utf8')
    assert.ok(text.includes(`skillNameRule = RegExp(r'${pattern}')`), 'the Flutter rule moved')
    assert.ok(text.includes(`maxNameChars = ${maxLength};`), 'the Flutter limit moved')
  }
})

// A clause of the schema taken out must let a bad value in: nothing else is what refuses it.
const MUTANTS: { clause: string; from: string; to: string; lets: unknown[] }[] = [
  {
    clause: 'the pattern of a name',
    from: '"pattern": "^[a-z0-9]+(-[a-z0-9]+)*$" }',
    to: '"pattern": "^.*$" }',
    lets: ['Travel', 'a--b', '-a', 'a-', 'a b'].map((n) => skill(n)),
  },
  {
    clause: 'the length of a name',
    from: '"minLength": 1, "maxLength": 64, "pattern"',
    to: '"minLength": 1, "maxLength": 640, "pattern"',
    lets: [skill('x'.repeat(65))],
  },
  {
    clause: 'the characters of a path (no backslash, no control character, no empty segment)',
    from: '"pattern": "^[^\\\\\\\\/\\\\u0000-\\\\u001f\\\\u007f]+(/[^\\\\\\\\/\\\\u0000-\\\\u001f\\\\u007f]+)*$",',
    to: '"pattern": "^.*$",',
    lets: ['a\\b', 'a\tb', 'a\u007fb', 'a//b', '/a', 'a/'].map((p) => skill('ok', p)),
  },
  {
    clause: 'no "." or ".." segment',
    from: '"not": { "pattern": "(^|/)\\\\.\\\\.?(/|$)" }',
    to: '"not": { "pattern": "^$" }',
    lets: ['.', '..', './a', 'a/./b', 'a/..', '../a'].map((p) => skill('ok', p)),
  },
  {
    clause: 'the length of a path',
    from: '"minLength": 1,\n                "maxLength": 240,',
    to: '"minLength": 1,\n                "maxLength": 2400,',
    lets: [skill('ok', 'x'.repeat(241))],
  },
]

for (const m of MUTANTS) {
  test(`the schema without ${m.clause} lets in what it refused`, () => {
    const text = readFileSync(BACKUP_SCHEMA_PATH, 'utf8')
    assert.equal(text.split(m.from).length, 2, 'the clause is in the schema, once')
    const mutant = createBackupValidators(loadBackupSchema(text.replace(m.from, m.to)))
    for (const value of m.lets) {
      assert.equal(problem(validators, value), true, `refused: ${JSON.stringify(value)}`)
      assert.equal(problem(mutant, value), false, `let in: ${JSON.stringify(value)}`)
    }
  })
}
