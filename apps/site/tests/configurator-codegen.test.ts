// src/scripts/configurator/codegen.ts: the code under the chat configurator, for each framework
// and for a few combinations of choices. It writes only what differs from the defaults, the same
// config in every framework, and nothing of the preview's own script (its scripted model, its
// pretend tools, its approval rules).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  FRAMEWORKS,
  codeTokens,
  generate,
  previewTokens,
  tokensOf,
} from '../src/scripts/configurator/codegen.ts'
import { presetOf } from '../src/scripts/configurator/presets.ts'
import {
  SITE_COLOURS,
  defaultState,
  type ConfigState,
} from '../src/scripts/configurator/options.ts'

const state = (change: (s: ConfigState) => void = () => {}): ConfigState => {
  const s = defaultState()
  change(s)
  return s
}

/** What only the preview has: never in the code. */
const PREVIEW_ONLY =
  /scripted|search_changelog|send_email|directory__list_team|'fs_\*'|generate_image: 'allow'|zoom/

test('every framework: a chat with the defaults, the agent config and no preview internals', () => {
  for (const { id } of FRAMEWORKS) {
    const code = generate(defaultState(), id)
    assert.doesNotMatch(code, PREVIEW_ONLY, id)
    assert.match(
      code,
      /model: \{\s*providerType: 'google',\s*model: 'gemini-3\.5-flash',\s*credentialRef: 'google',?\s*\}/,
    )
    assert.match(code, /toolApproval: \{ mode: 'ask-writes' \}/, id)
    assert.match(code, /new VaultCredentialStore\(\)/, id)
    assert.match(code, /createFileTools\(files\)/, id)
    assert.match(code, /\.\.\.myTools/, id)
    // Defaults are not written: no mode, limits, theme off 'auto'... only the dark theme picked.
    assert.doesNotMatch(code, /maxToolCalls|maxIterations|maxTotalTokens|mode: 'plan'/, id)
    assert.doesNotMatch(code, /--awr-density|--awr-radius/, id)
  }
})

test('React: AgentChat with useAgent over a module-level config, its own package and CSS', () => {
  const code = generate(defaultState(), 'react')
  assert.match(
    code,
    /^import \{[\s\S]*AgentChat,[\s\S]*useAgent,[\s\S]*\} from '@dudko\.dev\/agent-web-react'/,
  )
  assert.match(code, /import '@dudko\.dev\/agent-web-react\/styles\.css'/)
  assert.match(code, /const config: BrowserAgentConfig = \{/)
  assert.match(code, /const agent = useAgent\(config\)/)
  assert.match(code, /<AgentChat\n\s+controller=\{agent\}\n\s+title="Assistant"/)
  assert.match(code, /\n\s+history\n/)
  assert.match(code, /files=\{files\}/)
  assert.doesNotMatch(code, /@dudko\.dev\/agent-web'/) // the React package re-exports the core's
})

test('plain HTML: the element, a module script, the config as a property', () => {
  const code = generate(defaultState(), 'element')
  assert.match(
    code,
    /<dd-agent-chat id="chat" chat-title="Assistant" theme="dark"><\/dd-agent-chat>/,
  )
  assert.match(code, /<script type="module">\n {2}import '@dudko\.dev\/agent-web-element'/)
  assert.match(code, /chat\.files = files/)
  assert.match(code, /chat\.config = config/)
  assert.doesNotMatch(code, /BrowserAgentConfig/) // JavaScript in a page: no types
})

test('Vue, Angular, Svelte: <dd-agent-chat> with the agent module, properties bound their way', () => {
  const vue = generate(defaultState(), 'vue')
  assert.match(vue, /isCustomElement/)
  assert.match(vue, /:config\.prop="config"/)
  assert.match(vue, /:files\.prop="files"/)
  assert.match(vue, /\/\/ agent\.ts\n/)
  assert.match(vue, /export const config: BrowserAgentConfig = \{/)
  assert.match(vue, /export const files = new VirtualFileSystem/)

  const angular = generate(defaultState(), 'angular')
  assert.match(angular, /schemas: \[CUSTOM_ELEMENTS_SCHEMA\]/)
  assert.match(angular, /\[config\]="config"/)
  assert.match(angular, /import \{ config, files \} from '\.\/agent'/)
  assert.match(
    angular,
    /export class AssistantComponent \{\n {2}config = config\n {2}files = files\n\}/,
  )

  const svelte = generate(defaultState(), 'svelte')
  assert.match(svelte, /<dd-agent-chat \{config\} \{files\}/)
  assert.match(svelte, /:global\(dd-agent-chat\)/)
  for (const code of [vue, angular, svelte]) {
    assert.match(code, /import '@dudko\.dev\/agent-web-element'/)
    assert.match(code, /from '@dudko\.dev\/agent-web'/)
  }
})

test('parts: a hidden part is written in each framework its own way; the defaults are not', () => {
  const s = state((s) => {
    s.parts.showThoughts = false
    s.parts.showApprovalMode = false
    s.parts.history = false
  })
  const react = generate(s, 'react')
  assert.match(react, /showThoughts=\{false\}/)
  assert.match(react, /composer=\{\{ showApprovalMode: false \}\}/)
  assert.doesNotMatch(react, /\n\s+history\n/)
  assert.doesNotMatch(react, /showActivity/)
  const html = generate(s, 'element')
  assert.match(html, /chat\.options = \{\n {4}showThoughts: false,\n {2}\}/)
  assert.match(html, /chat\.composer = \{\n {4}showApprovalMode: false,\n {2}\}/)
  assert.match(html, /chat\.history = false/)
  const vue = generate(s, 'vue')
  assert.match(vue, /:options\.prop="options"/)
  assert.match(vue, /export const options = \{\n {2}showThoughts: false,\n\}/)
  assert.match(vue, /export const history = false/)

  const noComposer = state((s) => (s.parts.composer = false))
  assert.match(generate(noComposer, 'react'), /composer=\{false\}/)
  assert.match(generate(noComposer, 'element'), /chat\.composer = false/)
})

test('design: tokens (density among them), skin, theme, language and labels', () => {
  const s = state((s) => {
    Object.assign(s.design, {
      skin: 'glass',
      theme: 'light',
      accent: '#0a7f5a',
      radius: 16,
      density: 'compact',
      lang: 'ru',
      title: 'Help',
    })
    s.labels.send = 'Go'
  })
  const react = generate(s, 'react')
  assert.match(react, /'--awr-accent': '#0a7f5a'/)
  assert.match(react, /'--awr-glass-accent': '#0a7f5a'/)
  assert.match(react, /'--awr-radius': '16px'/)
  assert.match(react, /'--awr-density': '0\.75'/)
  assert.match(react, /skin="glass"/)
  assert.match(react, /theme="light"/)
  assert.match(react, /title="Help"/)
  assert.match(react, /\.\.\.\(await loadAgentLabels\('ru'\)\),\n {2}send: 'Go',/)
  const html = generate(s, 'element')
  assert.match(html, / {4}--awr-density: 0\.75;/)
  assert.match(html, /chat-title="Help" lang="ru" theme="light" skin="glass"/)
  assert.match(html, /chat\.labels = \{\n {4}send: 'Go',\n {2}\}/)
  const roomy = generate(
    state((s) => (s.design.density = 'roomy')),
    'svelte',
  )
  assert.match(roomy, /--awr-density: 1\.25;/)
})

test("colours: a text colour is the icons' too; on glass the background is the canvas", () => {
  const plain = state((s) => Object.assign(s.design, { fg: '#f76b15', bg: '#101010' }))
  assert.deepEqual(tokensOf(plain), [
    ['--awr-bg', '#101010'],
    ['--awr-fg', '#f76b15'],
    ['--awr-icon', '#f76b15'],
  ])
  assert.match(generate(plain, 'react'), /'--awr-icon': '#f76b15'/)
  const glass = state((s) => Object.assign(s.design, { skin: 'glass', bg: '#101010' }))
  assert.deepEqual(tokensOf(glass), [['--awr-glass-canvas', '#101010']])
})

test("the preview: the site's colours only in the standard dark look, the radius always", () => {
  const dark = previewTokens(defaultState())
  assert.equal(dark['--awr-bg'], SITE_COLOURS.bg)
  assert.equal(dark['--awr-radius'], '12px')
  // Auto follows the device: the chat's own palette, not the site's dark one.
  for (const change of [
    (s: ConfigState) => (s.design.theme = 'auto'),
    (s: ConfigState) => (s.design.theme = 'light'),
    (s: ConfigState) => (s.design.skin = 'glass'),
  ]) {
    const t = previewTokens(state(change))
    assert.equal(t['--awr-bg'], undefined)
    assert.equal(t['--awr-accent'], undefined)
  }
  // A colour of the person's wins over the site's.
  const own = previewTokens(state((s) => (s.design.fg = '#f76b15')))
  assert.equal(own['--awr-fg'], '#f76b15')
  assert.equal(own['--awr-icon'], '#f76b15')
})

test('agent: features off, MCP, skills, memory, models per stage, mode and limits', () => {
  const s = state((s) => {
    Object.assign(s.agent, {
      files: false,
      tools: false,
      webSearch: false,
      askUser: false,
      mcp: true,
      skills: true,
      memory: true,
      approval: 'ask-all',
      mode: 'auto',
      maxToolCalls: 24,
      maxIterations: 4,
      maxTotalTokens: 200000,
      planner: { provider: 'anthropic', model: 'claude-opus-5' },
      synthesizer: { provider: 'google', model: 'gemini-3.5-pro' },
    })
  })
  for (const { id } of FRAMEWORKS) {
    const code = generate(s, id)
    assert.doesNotMatch(code, /createFileTools|myTools|search:|askUser/, id)
    assert.match(
      code,
      /connectMcpHttp\(\{ docs: \{ url: 'https:\/\/mcp\.example\.com\/mcp' \} \}\)/,
    )
    assert.match(code, /tools: \{ \.\.\.mcp\.tools \}/, id)
    assert.match(code, /defineSkill\(/, id)
    assert.match(code, /memory: new IndexedDBStore\(\)/, id)
    assert.match(code, /toolApproval: \{ mode: 'ask-all' \}/, id)
    assert.match(code, /mode: 'auto'/, id)
    assert.match(code, /maxToolCalls: 24/, id)
    assert.match(code, /maxIterations: 4/, id)
    assert.match(code, /limits: \{ maxTotalTokens: 200000 \}/, id)
    // Another provider: a whole spec; the executor's provider: only the model.
    assert.match(
      code,
      /planner: \{[\s\S]*providerType: 'anthropic',[\s\S]*model: 'claude-opus-5'/,
      id,
    )
    assert.match(code, /synthesizer: \{ model: 'gemini-3\.5-pro' \}/, id)
    // Pictures stay on: without file tools, the media config names the workspace itself.
    assert.match(code, /media: \{[\s\S]*imageModel:[\s\S]*files,?\s*\}/, id)
  }
})

test('nothing switched that needs a workspace: no VirtualFileSystem at all', () => {
  const s = state((s) => {
    s.parts.files = false
    s.agent.files = false
    s.agent.images = false
  })
  for (const { id } of FRAMEWORKS) {
    const code = generate(s, id)
    assert.doesNotMatch(code, /VirtualFileSystem|files/, id)
  }
})

test('a label with a quote stays a valid string', () => {
  const code = generate(
    state((s) => (s.labels.send = "Don't wait")),
    'react',
  )
  assert.match(code, /send: 'Don\\'t wait'/)
})

/** A preset applied as the Design tab does: its id, theme, skin and radius; no token of its own. */
const withPreset = (id: string, change: (s: ConfigState) => void = () => {}): ConfigState =>
  state((s) => {
    const p = presetOf(id)!
    Object.assign(s.design, {
      preset: p.id,
      theme: p.theme,
      skin: p.skin,
      radius: parseInt(p.tokens['--awr-radius'] ?? '12', 10),
      tokens: {},
    })
    change(s)
  })

test('a preset: `preset="…"` in every framework, no token block, its theme and skin not repeated', () => {
  const paper = withPreset('paper')
  assert.deepEqual(codeTokens(paper), [])
  const react = generate(paper, 'react')
  assert.match(react, /\n\s+preset="paper"\n/)
  assert.doesNotMatch(react, /--awr-|theme=|skin=/)
  assert.match(react, /style=\{\{ height: 640 \}\}/)
  const html = generate(paper, 'element')
  assert.match(
    html,
    /<dd-agent-chat id="chat" chat-title="Assistant" preset="paper"><\/dd-agent-chat>/,
  )
  assert.match(html, /dd-agent-chat \{\n {4}height: 640px;\n {2}\}/)
  assert.doesNotMatch(html, /--awr-/)
  for (const id of ['vue', 'angular', 'svelte'] as const) {
    const code = generate(paper, id)
    assert.match(code, /preset="paper"/, id)
    assert.doesNotMatch(code, /--awr-|theme="/, id)
  }
  const liquid = generate(withPreset('liquid'), 'element')
  assert.match(liquid, /preset="liquid"/)
  assert.doesNotMatch(liquid, /skin=|theme=|--awr-/)
})

test('a preset tweaked: only the tokens changed on top of it, and a theme or skin of its own', () => {
  const s = withPreset('paper', (s) => {
    s.design.accent = '#0a7f5a'
    s.design.density = 'compact'
    s.design.tokens['--awr-card-bg'] = '#f6efe3' // the preset's own value: nothing changed
    s.design.tokens['--awr-border'] = '#cccccc'
  })
  assert.deepEqual(codeTokens(s), [
    ['--awr-accent', '#0a7f5a'],
    ['--awr-density', '0.75'],
    ['--awr-border', '#cccccc'],
  ])
  const react = generate(s, 'react')
  assert.match(react, /preset="paper"/)
  assert.match(react, /'--awr-accent': '#0a7f5a'/)
  assert.doesNotMatch(react, /--awr-bg|--awr-card-bg|--awr-radius/)
  const html = generate(s, 'element')
  assert.match(html, /--awr-border: #cccccc;/)
  assert.doesNotMatch(html, /--awr-bg|--awr-card-bg/)
  // A theme / skin other than the preset's is written; the preset's own is not.
  const flipped = generate(
    withPreset('paper', (s) => (s.design.theme = 'dark')),
    'element',
  )
  assert.match(flipped, /preset="paper" theme="dark"/)
  const plain = generate(
    withPreset('liquid', (s) => (s.design.skin = 'default')),
    'react',
  )
  assert.match(plain, /preset="liquid"\n\s+skin="default"/)
  // A changed radius is a token on top.
  assert.deepEqual(codeTokens(withPreset('paper', (s) => (s.design.radius = 4))), [
    ['--awr-radius', '4px'],
  ])
})

test('the preview with a preset: no site colours, the radius, and only the changes on top', () => {
  const t = previewTokens(withPreset('graphite', (s) => (s.design.accent = '#ff0000')))
  assert.deepEqual(t, { '--awr-radius': '14px', '--awr-accent': '#ff0000' })
})
