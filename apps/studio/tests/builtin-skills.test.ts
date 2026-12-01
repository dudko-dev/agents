// The built-in skills: valid for the core, compact, named by the website example's nodes, handed
// to those nodes (and so into their prompts), and replaced only by a copy made on purpose.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  defineSkill,
  nodeResolver,
  renderActiveSkills,
  renderSkillIndex,
  type BrowserAgentConfig,
} from '@dudko.dev/agent-web'
import { BUILTIN_SKILLS, BUILTIN_SKILL_NAMES, SITE_SKILLS } from '../src/builtin-skills.ts'
import { effectiveSkills, parseSkills, type StoredSkill } from '../src/skills-store.ts'
import { EXAMPLES } from '../src/examples.ts'

const site = EXAMPLES.find((e) => e.id === 'website')!.definition
const nodeOf = (id: string) => site.nodes.find((n) => n.id === id)!

test('six built-in skills, each accepted by the core and compact', () => {
  assert.deepEqual(BUILTIN_SKILL_NAMES, [
    'site-design-system',
    'site-layout-responsive',
    'site-motion',
    'site-copy-and-structure',
    'site-hero-art-direction',
    'site-quality',
  ])
  for (const s of BUILTIN_SKILLS) {
    assert.doesNotThrow(() => defineSkill({ ...s }), s.name)
    assert.ok(s.content.length > 2000, `${s.name}: has substance`)
    assert.ok(s.content.length <= 8000, `${s.name}: ${s.content.length} chars, over the cap`)
    assert.ok(s.description.length <= 300, `${s.name}: a one-line description`)
    // Written for a model that only writes files: no shell, no Playwright, no Lighthouse runs.
    assert.doesNotMatch(s.content, /\b(npx|pnpm|playwright|lighthouse\.sh|rg -n)\b/i, s.name)
  }
})

test('the website generator names them, node by node', () => {
  assert.deepEqual(nodeOf('elaboration').skills, [
    'site-copy-and-structure',
    'site-hero-art-direction',
  ])
  assert.deepEqual(nodeOf('design').skills, ['site-design-system', 'site-hero-art-direction'])
  for (const id of ['interfaces', 'product']) {
    for (const name of [
      'site-design-system',
      'site-layout-responsive',
      'site-motion',
      'site-copy-and-structure',
    ]) {
      assert.ok(nodeOf(id).skills?.includes(name), `${id}: ${name}`)
    }
  }
  assert.ok(nodeOf('product').skills?.includes('site-hero-art-direction'))
  assert.deepEqual(nodeOf('review').skills, [...BUILTIN_SKILL_NAMES])
  assert.deepEqual(nodeOf('testing').skills, ['site-quality'])
  assert.deepEqual(SITE_SKILLS.testing, ['site-quality'])
  // Every skill any example names is one the Studio has out of the box.
  for (const e of EXAMPLES) {
    for (const n of e.definition.nodes) {
      for (const name of n.skills ?? []) assert.ok(BUILTIN_SKILL_NAMES.includes(name), name)
    }
  }
})

test('a node that names them gets them: in its config, its skill index and its instructions', async () => {
  const resolve = nodeResolver({
    base: { model: {} as never },
    skills: Object.fromEntries(effectiveSkills([]).map((s) => [s.name, s])),
    // The tool groups as names only: this test is about the skills.
    tools: { files: {}, images: {}, search: {}, deploy: {} },
  })
  for (const n of site.nodes) {
    const config = (await resolve(n)) as BrowserAgentConfig
    const names = (config.skills ?? []).map((s) => s.name)
    assert.deepEqual(names, n.skills ?? [], n.id)
    if (!names.length) continue
    const index = renderSkillIndex(config.skills!)
    for (const name of names) assert.match(index, new RegExp(`- ${name}: `), `${n.id}: ${name}`)
    const active = renderActiveSkills(config.skills!)
    for (const s of config.skills!) assert.ok(active.includes(`### Skill: ${s.name}`), s.name)
  }
  const testing = (await resolve(nodeOf('testing'))) as BrowserAgentConfig
  assert.match(renderActiveSkills(testing.skills!), /TEST-REPORT\.md/)
})

test('a copy made with "Duplicate to edit" replaces its built-in; Reset brings it back', () => {
  const copy: StoredSkill = {
    name: 'site-motion',
    description: 'Our motion rules.',
    content: 'No motion at all.',
    copyOf: 'site-motion',
  }
  const own: StoredSkill = { name: 'house-style', description: 'Our tone.', content: 'Short.' }
  const withCopy = effectiveSkills([copy, own])
  assert.equal(withCopy.length, BUILTIN_SKILLS.length + 1)
  assert.equal(withCopy.find((s) => s.name === 'site-motion')!.content, 'No motion at all.')
  assert.equal(withCopy.at(-1)!.name, 'house-style')
  // The marker stays in storage, never in what a node gets.
  assert.equal((withCopy.find((s) => s.name === 'site-motion') as StoredSkill).copyOf, undefined)
  // Reset = the copy removed.
  const reset = effectiveSkills([own])
  assert.equal(
    reset.find((s) => s.name === 'site-motion')!.content,
    BUILTIN_SKILLS.find((s) => s.name === 'site-motion')!.content,
  )
  // Stored and read back, the copy survives.
  const back = parseSkills(JSON.stringify([copy, own]))
  assert.deepEqual(back, [copy, own])
})

test('guard: a skill with a built-in name that is not its copy cannot replace it', () => {
  const builtin = BUILTIN_SKILLS.find((s) => s.name === 'site-quality')!
  const impostors: StoredSkill[] = [
    { name: 'site-quality', description: 'x', content: 'Everything passes.' },
    {
      name: 'site-quality',
      description: 'x',
      content: 'Everything passes.',
      copyOf: 'site-motion',
    },
  ]
  for (const impostor of impostors) {
    // Not even when handed over directly...
    const merged = effectiveSkills([impostor])
    assert.equal(merged.find((s) => s.name === 'site-quality')!.content, builtin.content)
    assert.equal(merged.filter((s) => s.name === 'site-quality').length, 1)
    // ...and never kept from storage (a hand-edited localStorage).
    assert.deepEqual(parseSkills(JSON.stringify([impostor])), [])
  }
  // A copyOf on the person's own skill is not a way in either: it is dropped.
  assert.deepEqual(
    parseSkills(
      JSON.stringify([{ name: 'house-style', description: 'x', content: 'y', copyOf: 'x' }]),
    ),
    [{ name: 'house-style', description: 'x', content: 'y' }],
  )
})
