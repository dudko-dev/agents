import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { parseSkillMarkdown } from '@dudko.dev/agent-web'
import { CONSENT_RULES, agentRules, consentRulesFor } from '../src/agent/consent.ts'
import {
  ALL_FEATURES,
  FEATURE_SKILLS,
  WORKSPACE_TOOLS,
  builtinSkillsFor,
  excludedFor,
  featureSkillsOff,
  featuresKey,
  isToolOff,
  withFeatures,
  type ToolFeatures,
} from '../src/agent/features.ts'
import {
  SYSTEM_INSTRUCTION,
  systemInstruction,
  withoutConverters,
} from '../src/agent/instructions.ts'
import { SettingsSchema } from '../src/backup/format.ts'
import { SEARCH_FILES_TOOL } from '../src/knowledge/tools.ts'
import { DEFAULT_SETTINGS, parseSettings } from '../src/state/settings.ts'
import { pdfAttachment } from '../src/tools/docs/pdf.ts'
import { MAKE_VOICE_TOOL } from '../src/voice-clone/tool.ts'

/**
 * Settings → App and data → Tools: `run_js`, SQL and the files, each a switch (`agent/features.ts`).
 * Off means ABSENT - the tool, its built-in skill, its consent rule and its words in the
 * instruction - and on again restores everything; the workspace off deletes no file.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const off = (feature: keyof ToolFeatures): ToolFeatures => ({ ...ALL_FEATURES, [feature]: false })
const NONE: ToolFeatures = { runJs: false, runSql: false, workspace: false }

/** Every tool name the app or the core mounts that a switch is about, as the agent would get it. */
const TOOLS = Object.fromEntries(
  [
    'run_js',
    'run_sql',
    'sql_tables',
    'sql_load_file',
    'fs_list',
    'fs_read',
    'fs_write',
    'fs_delete',
    'pdf_to_markdown',
    'vectorize_image',
    'search_files',
    'search_chats',
    'read_chat_excerpt',
    'transcribe_audio',
    'make_voice',
    'generate_image',
    'remember_fact',
    'web_search',
    'srv__tool',
  ].map((name) => [name, { name }]),
)
const namesOf = (features: ToolFeatures) => Object.keys(withFeatures(TOOLS, features)).sort()
const skill = (dir: string) => parseSkillMarkdown(read(`../src/skills/${dir}/SKILL.md`))
const BUILTIN = [skill('run-js'), skill('sql'), skill('files')]

/** The tool names an instruction mentions. */
const named = (text: string) =>
  new Set(
    text.match(
      /\b(run_js|run_sql|sql_tables|sql_load_file|fs_\w+|pdf_to_markdown|vectorize_image|search_files|transcribe_audio|make_voice)\b/g,
    ),
  )
const instructionsOf = (features: ToolFeatures) =>
  [false, true].flatMap((compact) =>
    [false, true].flatMap((localSearch) =>
      [undefined, 'gemini-image'].map((model) =>
        systemInstruction('ask', model, true, true, [], localSearch, 'provider', compact, features),
      ),
    ),
  )

describe('settings: three switches, on by default, no version', () => {
  test('defaults: all on', () => {
    assert.equal(DEFAULT_SETTINGS.runJs, true)
    assert.equal(DEFAULT_SETTINGS.runSql, true)
    assert.equal(DEFAULT_SETTINGS.workspace, true)
  })
  test('a record from before them (no field) reads each as ON; only `false` is off (mutation: `=== true` → fails)', () => {
    const old = parseSettings(JSON.stringify({ v: DEFAULT_SETTINGS.v }))
    assert.deepEqual([old.runJs, old.runSql, old.workspace], [true, true, true])
    for (const feature of ['runJs', 'runSql', 'workspace'] as const) {
      const v = DEFAULT_SETTINGS.v
      assert.equal(parseSettings(JSON.stringify({ v, [feature]: false }))[feature], false)
      assert.equal(parseSettings(JSON.stringify({ v, [feature]: 'no' }))[feature], true)
      assert.equal(parseSettings(JSON.stringify({ v, [feature]: true }))[feature], true)
    }
  })
  test('a backup carries them and checks their type', () => {
    assert.equal(
      SettingsSchema.safeParse({ runJs: false, runSql: true, workspace: false }).success,
      true,
    )
    assert.equal(SettingsSchema.safeParse({ workspace: 'off' }).success, false)
    assert.equal(SettingsSchema.safeParse({}).success, true)
  })
})

describe('the tools: a feature off is absent', () => {
  test('all on: the very same tool set (nothing copied, nothing missing)', () => {
    assert.equal(withFeatures(TOOLS, ALL_FEATURES), TOOLS)
    assert.deepEqual(excludedFor(ALL_FEATURES), [])
  })
  test('run_js off: no run_js, and the core is told not to mount one (mutation: drop it → fails)', () => {
    const names = namesOf(off('runJs'))
    assert.ok(!names.includes('run_js'))
    assert.deepEqual(
      names,
      Object.keys(TOOLS)
        .filter((n) => n !== 'run_js')
        .sort(),
    )
    assert.deepEqual(excludedFor(off('runJs')), ['run_js'])
  })
  test('SQL off: no run_sql, sql_tables or sql_load_file - nothing else', () => {
    const names = namesOf(off('runSql'))
    for (const name of ['run_sql', 'sql_tables', 'sql_load_file']) assert.ok(!names.includes(name))
    assert.equal(names.length, Object.keys(TOOLS).length - 3)
    assert.deepEqual(excludedFor(off('runSql')), [])
  })
  test('files off: no fs_* and no tool that works on a file of the workspace; chats, memory, MCP stay', () => {
    const names = namesOf(off('workspace'))
    for (const name of names) assert.ok(!name.startsWith('fs_'), name)
    for (const name of WORKSPACE_TOOLS) assert.ok(!names.includes(name), name)
    for (const name of ['run_js', 'run_sql', 'sql_tables', 'search_chats', 'read_chat_excerpt'])
      assert.ok(names.includes(name), name)
    for (const name of ['generate_image', 'remember_fact', 'web_search', 'srv__tool'])
      assert.ok(names.includes(name), name)
    // The core's own transcribe_audio reads the workspace's audio: not mounted either.
    assert.deepEqual(excludedFor(off('workspace')), ['transcribe_audio'])
    assert.equal(isToolOff('fs_anything_new', off('workspace')), true)
  })
  test('on again: everything back', () => {
    assert.deepEqual(namesOf({ ...NONE, ...ALL_FEATURES }), Object.keys(TOOLS).sort())
  })
  test("the workspace tools' names are their modules' constants (features.ts imports nothing)", () => {
    assert.ok((WORKSPACE_TOOLS as readonly string[]).includes(SEARCH_FILES_TOOL))
    assert.ok((WORKSPACE_TOOLS as readonly string[]).includes(MAKE_VOICE_TOOL))
    assert.doesNotMatch(read('../src/agent/features.ts'), /^import (?!type)/m)
  })
  test('the agent: no sandbox without run_js, the tools filtered, excludedTools set, no reference pictures without files', () => {
    const src = read('../src/agent/use-app-agent.ts')
    assert.match(src, /\.\.\.\(features\.runJs\s*\?\s*\{\s*sandbox:/)
    assert.match(src, /withFeatures\(allTools, features\)/)
    assert.match(src, /withFeatures\(allKnowledgeTools, features\)/)
    assert.match(src, /withFeatures\(allVoiceTools, features\)/)
    assert.match(src, /excludedTools: excludedFor\(features\)/)
    assert.match(src, /features\.workspace && !isDeviceImage\(image\)/)
    assert.match(src, /agentRules\([\s\S]{0,600}?\],\s*features,?\s*\)/)
    assert.match(read('../src/App.tsx'), /features=\{features\}/)
  })
  test('the key of the switches changes with each one (the agent is built again)', () => {
    const keys = new Set(
      [ALL_FEATURES, off('runJs'), off('runSql'), off('workspace'), NONE].map(featuresKey),
    )
    assert.equal(keys.size, 5)
  })
})

describe('the built-in skills: a feature off offers none', () => {
  test('each skill is the one of its feature', () => {
    assert.deepEqual(
      BUILTIN.map((s) => s.name),
      [FEATURE_SKILLS.runJs, FEATURE_SKILLS.runSql, FEATURE_SKILLS.workspace],
    )
  })
  test('all on: all three; each off: its own gone, the others kept (mutation: ignore a feature → fails)', () => {
    assert.equal(builtinSkillsFor(BUILTIN, ALL_FEATURES).length, 3)
    for (const feature of ['runJs', 'runSql', 'workspace'] as const) {
      const names = builtinSkillsFor(BUILTIN, off(feature)).map((s) => s.name)
      assert.deepEqual(
        names,
        BUILTIN.map((s) => s.name).filter((n) => n !== FEATURE_SKILLS[feature]),
      )
      assert.deepEqual(featureSkillsOff(off(feature)), [FEATURE_SKILLS[feature]])
    }
    assert.deepEqual(builtinSkillsFor(BUILTIN, NONE), [])
  })
  test('the chat and Settings → Skills both list them through builtinSkillsFor', () => {
    assert.match(
      read('../src/ui/ChatRoute.tsx'),
      /builtinSkillsFor\(BUILTIN_SKILLS, props\.features\)/,
    )
    assert.match(
      read('../src/ui/settings/SkillsSection.tsx'),
      /builtinSkillsFor\(BUILTIN_SKILLS, features\)\.map/,
    )
  })
})

describe('consent: a rule never names a tool that is off', () => {
  test('all on: CONSENT_RULES as they are', () => {
    assert.deepEqual(consentRulesFor(ALL_FEATURES), { ...CONSENT_RULES })
    assert.deepEqual(agentRules({}, []), { ...CONSENT_RULES })
  })
  test('files off: no pdf_to_markdown, vectorize_image or make_voice; the rest kept', () => {
    const rules = agentRules({ srv__x: 'allow' }, [], off('workspace'))
    for (const name of ['pdf_to_markdown', 'vectorize_image', 'make_voice'])
      assert.ok(!(name in rules), name)
    assert.equal(rules.generate_image, 'allow')
    assert.equal(rules.remember_fact, 'allow')
    assert.equal(rules['srv__x'], 'allow')
    for (const name of Object.keys(rules)) assert.equal(isToolOff(name, off('workspace')), false)
  })
  test('run_js and SQL never had a rule (run_js asks; SQL is read-only): nothing changes', () => {
    assert.deepEqual(consentRulesFor(off('runJs')), { ...CONSENT_RULES })
    assert.deepEqual(consentRulesFor(off('runSql')), { ...CONSENT_RULES })
  })
})

describe('the instruction: a tool that is off is never named', () => {
  test("no description another feature's tool carries into the request names run_js (the skills index, pdf_to_markdown)", async () => {
    const { PDF_TO_MARKDOWN_DESCRIPTION } = await import('../src/tools/docs/tools.ts')
    assert.doesNotMatch(PDF_TO_MARKDOWN_DESCRIPTION, /run_js|run_sql/)
    for (const s of BUILTIN.filter((s) => s.name !== FEATURE_SKILLS.runJs))
      assert.doesNotMatch(s.description, /run_js/, s.name)
    for (const s of BUILTIN.filter((s) => s.name !== FEATURE_SKILLS.runSql))
      assert.doesNotMatch(s.description, /run_sql|sql_tables/, s.name)
  })
  test('all on: byte for byte as before', () => {
    assert.equal(systemInstruction('ask', undefined), SYSTEM_INSTRUCTION)
    assert.equal(
      systemInstruction(
        'ask',
        undefined,
        false,
        false,
        undefined,
        false,
        'provider',
        false,
        ALL_FEATURES,
      ),
      SYSTEM_INSTRUCTION,
    )
  })
  test('run_js off: never run_js', () => {
    for (const text of instructionsOf(off('runJs'))) {
      assert.ok(!named(text).has('run_js'))
      assert.ok(named(text).has('run_sql'))
    }
  })
  test('SQL off: never run_sql, sql_tables or sql_load_file', () => {
    for (const text of instructionsOf(off('runSql'))) {
      for (const name of ['run_sql', 'sql_tables', 'sql_load_file'])
        assert.ok(!named(text).has(name))
      assert.ok(named(text).has('run_js'))
    }
  })
  test('files off: no file tool, and the model is told files are off (say it, give the content inline)', () => {
    for (const text of instructionsOf(off('workspace'))) {
      for (const name of named(text)) assert.ok(['run_js', 'run_sql'].includes(name), name)
      assert.match(text, /Files are (switched )?off in the user's settings/)
    }
    for (const text of instructionsOf(NONE)) assert.equal(named(text).size, 0)
  })
  test('files off and no converters: the PDF sentence is the one without a reader', () => {
    const text = withoutConverters(
      systemInstruction(
        'ask',
        undefined,
        false,
        false,
        [],
        false,
        'provider',
        false,
        off('workspace'),
      ),
    )
    assert.match(text, /There is no PDF reader here/)
    assert.doesNotMatch(text, /reaches you as Markdown/)
  })
})

describe("a long PDF's excerpt says how to read on - or that the rest is not kept", () => {
  const result = {
    markdown: 'x'.repeat(500),
    pdfType: 'TextBased',
    pageCount: 3,
    pagesNeedingOcr: [],
  }
  test('files off: no file to write, and the note says files are off (mutation: keep `full` → fails)', () => {
    const out = pdfAttachment(result as never, 'report.pdf', 100, 'none')
    assert.equal(out.full, undefined)
    assert.match(out.text, /The rest is not kept: files are off/)
    assert.doesNotMatch(out.text, /run_js|fs_read|\/attachments\//)
    assert.ok(out.text.endsWith('x'.repeat(100)))
  })
  test('run_js off: fs_read, never run_js', () => {
    const out = pdfAttachment(result as never, 'report.pdf', 100, 'fs_read')
    assert.match(out.text, /fs_read/)
    assert.doesNotMatch(out.text, /run_js/)
    assert.deepEqual(out.full, { path: '/attachments/report.md', text: 'x'.repeat(500) })
  })
  test('the default is as before: run_js', () => {
    assert.match(pdfAttachment(result as never, 'report.pdf', 100).text, /with run_js/)
  })
})

describe('the chat with files off: no panel, nothing kept, nothing deleted', () => {
  const screen = read('../src/ui/ChatScreen.tsx')
  test('the Files panel and its button are hidden (the React package: showFilesPanel)', () => {
    assert.match(screen, /showFilesPanel=\{workspace\}/)
  })
  test('the composer gets no files: an attachment goes with the message, not to the workspace', () => {
    assert.match(screen, /\.\.\.\(workspace \? \{\} : \{ files: undefined \}\)/)
  })
  test('the write-problem notice is shown only with files on', () => {
    assert.match(screen, /\{workspace && <WriteProblem/)
  })
  test('turning it off deletes nothing: no delete or clear of the workspace is wired to the switch', () => {
    const app = read('../src/App.tsx')
    const setter = app.slice(
      app.indexOf('const setFeatures'),
      app.indexOf('const setFeatures') + 200,
    )
    assert.match(setter, /update\(patch\)/)
    assert.doesNotMatch(setter, /delete|clear|wipe|drop/i)
  })
  test('Settings → App and data → Tools: three switches with their test ids', () => {
    const settings = read('../src/ui/Settings.tsx')
    for (const id of ['tools-setting', 'runjs-setting', 'runsql-setting', 'workspace-setting'])
      assert.ok(settings.includes(id), id)
    assert.match(settings, /<ToolsSection features=\{features\} onFeatures=\{onFeatures\} \/>/)
  })
})
