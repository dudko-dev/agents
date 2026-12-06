// The docs against the code: a config field, an env var or an event that exists in the code and is
// missing from its page - or named on the page and gone from the code - fails here. Read from the
// sources (no build), with the same crude parsing a reader would do: the top-level fields of an
// interface, the `AGENT_*` names the CLI reads, the `type: '...'` of the events.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const repo = fileURLToPath(new URL('../../../', import.meta.url))
const read = (path: string) => readFileSync(join(repo, path), 'utf8')
const walk = (dir: string): string[] =>
  readdirSync(join(repo, dir)).flatMap((name) => {
    const path = join(dir, name)
    return statSync(join(repo, path)).isDirectory() ? walk(path) : [path]
  })

/** The top-level field names of `interface <name> { ... }` in a source file. */
const fieldsOf = (source: string, name: string) => {
  const start = source.indexOf(`export interface ${name} {`)
  assert.ok(start >= 0, `interface ${name}`)
  const body = source.slice(start, source.indexOf('\n}', start))
  return [...body.matchAll(/^ {2}(?:readonly )?([a-zA-Z]+)\??:/gm)].map((m) => m[1]!)
}

/** The lines of a Markdown file from a heading to the next heading of the same level. */
const section = (markdown: string, heading: string) => {
  const start = markdown.indexOf(`\n${heading}\n`)
  assert.ok(start >= 0, heading)
  const level = heading.split(' ')[0]!
  const end = markdown.indexOf(`\n${level} `, start + heading.length + 2)
  return markdown.slice(start, end < 0 ? undefined : end)
}

/** The Node agent's docs: its README (also on npm), its capabilities and its CLI page. */
const nodeDocs = () =>
  ['packages/agent/README.md', 'packages/agent/docs/capabilities.md', 'packages/agent/docs/cli.md']
    .map(read)
    .join('\n')

const named = (markdown: string, name: string) =>
  markdown.includes(`\`${name}\``) || new RegExp(`\\b${name}\\??:`).test(markdown)

test('every field of the browser agent’s config has a row in its README’s table', () => {
  const fields = fieldsOf(read('packages/agent-web/src/config.ts'), 'BrowserAgentConfig')
  assert.ok(fields.length > 40, 'the interface was read')
  const table = section(read('packages/agent-web/README.md'), '## Configuration (highlights)')
  const rows = new Set(
    table
      .split('\n')
      .filter((l) => l.startsWith('| `'))
      .flatMap((l) => [...l.split('|')[1]!.matchAll(/`([a-zA-Z]+)`/g)].map((m) => m[1]!)),
  )
  assert.deepEqual(
    fields.filter((f) => !rows.has(f)),
    [],
    'add a row to the config table',
  )
  assert.deepEqual(
    [...rows].filter((r) => !fields.includes(r)),
    [],
    'a row for a field that is gone',
  )
})

test('every field of the Node agent’s config is documented on its pages', () => {
  const fields = fieldsOf(read('packages/agent/src/types.ts'), 'IAgentConfig')
  assert.ok(fields.length > 40, 'the interface was read')
  const readme = nodeDocs()
  assert.deepEqual(
    fields.filter((f) => !named(readme, f)),
    [],
  )
})

test('every AGENT_* variable the Node CLI reads is documented, and none that it does not', () => {
  const code = walk('packages/agent/src/cli')
    .filter((f) => f.endsWith('.ts'))
    .map(read)
    .join('\n')
  const readme = nodeDocs()
  const inCode = new Set([...code.matchAll(/\bAGENT_[A-Z0-9_]*[A-Z0-9]\b/g)].map((m) => m[0]))
  const inDocs = new Set([...readme.matchAll(/\bAGENT_[A-Z0-9_]*[A-Z0-9]\b/g)].map((m) => m[0]))
  // A family the README writes as `AGENT_PLANNER_*` (with its suffixes) covers its members, and a
  // name the code builds from a prefix (`${prefix}_PROVIDER_OPTIONS`) is its prefix there.
  const families = [...readme.matchAll(/\b(AGENT_[A-Z0-9_]+)_\*/g)].map((m) => m[1]!)
  const covered = (name: string) =>
    inDocs.has(name) ||
    families.some((f) => name.startsWith(`${f}_`)) ||
    [...inDocs].some((d) => d.startsWith(`${name}_`))
  assert.deepEqual(
    [...inCode].filter((n) => !covered(n)),
    [],
    'document the variable in the README (and env.example)',
  )
  // The package's own test harness reads a few too (a live model's address): not the CLI's, but real.
  const tests = walk('packages/agent/tests')
    .filter((f) => f.endsWith('.ts'))
    .map(read)
    .join('\n')
  const all = new Set([
    ...inCode,
    ...families,
    ...[...tests.matchAll(/\bAGENT_[A-Z0-9_]*[A-Z0-9]\b/g)].map((m) => m[0]),
  ])
  assert.deepEqual(
    [...inDocs].filter((n) => !all.has(n) && ![...inCode].some((c) => c.startsWith(`${n}_`))),
    [],
    'the README names a variable the CLI does not read',
  )
})

const eventTypes = (dir: string) =>
  new Set(
    walk(dir)
      .filter((f) => f.endsWith('.ts'))
      .flatMap((f) => [...read(f).matchAll(/type: '([a-z]+(?:\.[a-z-]+)+)'/g)].map((m) => m[1]!)),
  )

test('every event the browser agent emits is in the capabilities’ event reference', () => {
  const events = eventTypes('packages/agent-web/src')
  assert.ok(events.size > 40, 'the events were read')
  const reference = section(read('packages/agent-web/docs/capabilities.md'), '## Event reference')
  assert.deepEqual(
    [...events].filter((e) => !reference.includes(`\`${e}\``)),
    [],
    'add a row to the Event reference',
  )
})

test('every event the Node agent emits is on its pages', () => {
  const events = eventTypes('packages/agent/src')
  assert.ok(events.size > 40, 'the events were read')
  const readme = nodeDocs()
  assert.deepEqual(
    [...events].filter((e) => !readme.includes(`\`${e}\``) && !readme.includes(`'${e}'`)),
    [],
  )
})
