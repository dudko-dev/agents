// The code under the configurator: built from the same state as the preview, for React,
// <dd-agent-chat> in plain HTML, Vue, Angular and Svelte. Only what differs from the defaults is
// written, so the snippet stays the size of what the person changed, and nothing of the preview's
// own script (its scripted model, its fake tools, its approval rules) gets in: the code is what a
// host writes for the same choices. Pure: no DOM (tests/configurator-codegen.test.ts).
import {
  DENSITY,
  FONTS,
  PARTS,
  SITE_COLOURS,
  defaultState,
  type ConfigState,
  type Framework,
  type StageModel,
} from './options.ts'
import { presetOf, type Preset } from './presets.ts'

const q = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
const indent = (text: string, by: string) =>
  text
    .split('\n')
    .map((l) => (l ? by + l : l))
    .join('\n')

/** Split at the commas of the top level of a one-line `{ … }`. */
const topLevel = (inner: string): string[] => {
  const parts: string[] = []
  let depth = 0
  let quote = ''
  let start = 0
  for (let i = 0; i < inner.length; i += 1) {
    const c = inner[i]
    if (quote) {
      if (c === quote && inner[i - 1] !== '\\') quote = ''
    } else if (c === "'" || c === '"' || c === '`') quote = c
    else if (c === '{' || c === '[' || c === '(') depth += 1
    else if (c === '}' || c === ']' || c === ')') depth -= 1
    else if (c === ',' && depth === 0) {
      parts.push(inner.slice(start, i).trim())
      start = i + 1
    }
  }
  parts.push(inner.slice(start).trim())
  return parts.filter(Boolean)
}

/** A one-line `{ a, b }` longer than `max` becomes one entry a line (nested ones too). */
const wrap = (v: string, max = 60): string => {
  if (v.length <= max || !/^\{ .* \}$/.test(v) || v.includes('\n')) return v
  return `{\n${topLevel(v.slice(2, -2))
    .map((part) => {
      const at = part.indexOf(': ')
      return at > 0
        ? `  ${part.slice(0, at)}: ${wrap(part.slice(at + 2), max - 2).replace(/\n/g, '\n  ')},`
        : `  ${part},`
    })
    .join('\n')}\n}`
}

const key = (k: string) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : q(k))

/** An object literal from [key, already-written value] pairs; `[k, '']` is a shorthand / spread. */
const obj = (pairs: [string, string][], pad = '  '): string =>
  pairs.length === 0
    ? '{}'
    : `{\n${pairs
        .map(([k, v]) =>
          v === '' || k === v
            ? `${pad}${k},`
            : `${pad}${key(k)}: ${wrap(v).replace(/\n/g, `\n${pad}`)},`,
        )
        .join('\n')}\n}`

const spec = (m: StageModel) =>
  `{ providerType: ${q(m.provider)}, model: ${q(m.model)}, credentialRef: ${q(m.provider)} }`

/** A stage's override: only the model when the provider is the executor's. */
const stage = (m: StageModel, base: StageModel) =>
  m.provider === base.provider ? `{ model: ${q(m.model)} }` : spec(m)

const sameModel = (a: StageModel, b: StageModel) => a.provider === b.provider && a.model === b.model

// ── the agent's config (the same object in every framework) ─────────────────────────────────
interface ConfigCode {
  imports: { from: string; names: string[] }[]
  /** Module-level lines before the config. */
  setup: string[]
  /** The config object literal. */
  config: string
  /** Whether a workspace (`files`) is made. */
  files: boolean
}

/** Whether the code makes a workspace: the Files panel, the file tools or the pictures need one. */
const needsFiles = (s: ConfigState) => s.parts.files || s.agent.files || s.agent.images

/** Every import name of the core, with `type ` for the config's type (TypeScript only). */
const configCode = (s: ConfigState, typed: boolean, coreFrom: string): ConfigCode => {
  const a = s.agent
  const d = defaultState().agent
  const core: string[] = ['VaultCredentialStore']
  if (typed) core.push('type BrowserAgentConfig')
  const imports: ConfigCode['imports'] = []
  const setup: string[] = [
    '// API keys, encrypted at rest in IndexedDB',
    'const credentials = new VaultCredentialStore()',
  ]
  const pairs: [string, string][] = [['model', spec(a.executor)]]
  if (!sameModel(a.planner, a.executor)) pairs.push(['planner', stage(a.planner, a.executor)])
  if (!sameModel(a.synthesizer, a.executor))
    pairs.push(['synthesizer', stage(a.synthesizer, a.executor)])
  pairs.push(['credentials', ''])

  const files = needsFiles(s)
  if (files) {
    core.push('VirtualFileSystem')
    setup.push("const files = new VirtualFileSystem({ namespace: 'my-app' })")
  }
  const tools: string[] = []
  if (a.files) {
    core.push('createFileTools')
    tools.push('...createFileTools(files)')
  }
  if (a.tools) {
    imports.push({ from: './tools', names: ['myTools'] })
    tools.push('...myTools')
  }
  if (a.mcp) {
    imports.push({ from: '@dudko.dev/agent-web/mcp', names: ['connectMcpHttp'] })
    setup.push("const mcp = await connectMcpHttp({ docs: { url: 'https://mcp.example.com/mcp' } })")
    tools.push('...mcp.tools')
  }
  if (tools.length) pairs.push(['tools', `{ ${tools.join(', ')} }`])
  pairs.push(['toolApproval', `{ mode: ${q(a.approval)} }`])
  if (a.askUser) pairs.push(['askUser', 'true'])
  if (a.webSearch) pairs.push(['search', `{ provider: 'google', credentialRef: 'google' }`])
  if (a.images) {
    const image = `{ providerType: 'google', model: 'gemini-3.5-flash-image', credentialRef: 'google' }`
    // The pictures go to the file tools' workspace; without file tools, name it.
    pairs.push(['media', `{ imageModel: ${image}${a.files ? '' : ', files'} }`])
  }
  if (a.skills) {
    core.push('defineSkill')
    setup.push(
      "const skill = defineSkill({ name: 'house-style', description: 'How we write', content: '…' })",
    )
    pairs.push(['skills', '[skill]'])
  }
  if (a.memory) {
    core.push('IndexedDBStore')
    pairs.push(['memory', 'new IndexedDBStore()'])
  }
  if (a.mode !== d.mode) pairs.push(['mode', q(a.mode)])
  if (a.maxToolCalls !== d.maxToolCalls) pairs.push(['maxToolCalls', String(a.maxToolCalls)])
  if (a.maxIterations !== d.maxIterations) pairs.push(['maxIterations', String(a.maxIterations)])
  if (a.maxTotalTokens > 0) pairs.push(['limits', `{ maxTotalTokens: ${a.maxTotalTokens} }`])

  imports.unshift({ from: coreFrom, names: [...new Set(core)] })
  return { imports, setup, config: obj(pairs), files }
}

// ── the chat's look and parts ────────────────────────────────────────────────────────────────
/**
 * The `--awr-*` tokens the choices give, as the code sets them on the chat. A text colour of your
 * own is the icons' too (`--awr-icon`: the secondary text colour otherwise). On glass the
 * background colour is the canvas of the picture behind the glass (`--awr-glass-canvas`): the
 * chat's own background there is that picture.
 */
export const tokensOf = (s: ConfigState): [string, string][] => {
  const d = s.design
  const t: [string, string][] = []
  if (d.accent) {
    t.push(['--awr-accent', d.accent])
    if (d.skin === 'glass') t.push(['--awr-glass-accent', d.accent])
  }
  if (d.bg) t.push([d.skin === 'glass' ? '--awr-glass-canvas' : '--awr-bg', d.bg])
  if (d.fg) {
    t.push(['--awr-fg', d.fg])
    t.push(['--awr-icon', d.fg])
  }
  if (d.radius !== defaultState().design.radius) t.push(['--awr-radius', `${d.radius}px`])
  if (d.density !== 'default') t.push(['--awr-density', String(DENSITY[d.density])])
  const font = FONTS.find((f) => f.id === d.font)
  if (font?.css) t.push(['--awr-font', font.css])
  // Every other token set in the Design tab (a preset's among them): over the quick choices.
  for (const [name, value] of Object.entries(d.tokens)) {
    if (!value) continue
    const at = t.findIndex(([k]) => k === name)
    if (at >= 0) t[at] = [name, value]
    else t.push([name, value])
  }
  return t
}

/** The preset the look starts from, if any (`design.preset`). */
const presetOfState = (s: ConfigState): Preset | undefined =>
  s.design.preset ? presetOf(s.design.preset) : undefined

/**
 * The tokens the code writes: with a preset, only those changed on top of it (the chat takes the
 * rest from `preset`); without, every one the choices give (`tokensOf`).
 */
export const codeTokens = (s: ConfigState): [string, string][] => {
  const preset = presetOfState(s)
  const all = tokensOf(s)
  return preset ? all.filter(([k, v]) => preset.tokens[k] !== v) : all
}

/** The theme and skin the code writes: with a preset, only where they differ from its own. */
const lookAttrs = (s: ConfigState): { theme?: string; skin?: string; preset?: string } => {
  const d = s.design
  const preset = presetOfState(s)
  if (!preset)
    return {
      ...(d.theme !== 'auto' ? { theme: d.theme } : {}),
      ...(d.skin !== 'default' ? { skin: d.skin } : {}),
    }
  return {
    preset: preset.id,
    ...(d.theme !== preset.theme ? { theme: d.theme } : {}),
    ...(d.skin !== preset.skin ? { skin: d.skin } : {}),
  }
}

/**
 * The tokens of the live preview: the code's (`codeTokens`: the preset itself is the element's
 * `preset`), the radius always (the frame around the
 * chat follows it), and - in the dark theme of the standard skin, for what the person left
 * unchosen - the site's own colours, so the chat looks like the docs around it.
 */
export const previewTokens = (s: ConfigState): Record<string, string> => {
  const d = s.design
  const out: Record<string, string> = {}
  if (d.theme === 'dark' && d.skin === 'default' && !d.preset) {
    out['--awr-accent'] = SITE_COLOURS.accent
    out['--awr-bg'] = SITE_COLOURS.bg
    out['--awr-fg'] = SITE_COLOURS.fg
  }
  out['--awr-radius'] = `${d.radius}px`
  for (const [k, v] of codeTokens(s)) out[k] = v
  return out
}

const changedParts = (s: ConfigState) => PARTS.filter((p) => s.parts[p.key] !== p.def)

const partPairs = (s: ConfigState, where: 'options' | 'composer'): [string, string][] =>
  changedParts(s)
    .filter((p) => p.where === where)
    .map((p) => [p.key, String(s.parts[p.key])])

const labelPairs = (s: ConfigState): [string, string][] =>
  Object.entries(s.labels)
    .filter(([, v]) => v !== '')
    .map(([k, v]) => [k, q(v)])

const importLines = (imports: ConfigCode['imports']) => {
  const merged = new Map<string, string[]>()
  for (const i of imports) merged.set(i.from, [...(merged.get(i.from) ?? []), ...i.names])
  return [...merged]
    .filter(([, names]) => names.length)
    .map(([from, names]) => {
      const list = [...new Set(names)]
      const line = `import { ${list.join(', ')} } from ${q(from)}`
      return line.length <= 80
        ? line
        : `import {\n${list.map((n) => `  ${n},`).join('\n')}\n} from ${q(from)}`
    })
}

const configLine = (c: ConfigCode, typed: boolean, exported = false) =>
  `${exported ? 'export ' : ''}const config${typed ? ': BrowserAgentConfig' : ''} = ${c.config}`

// ── React ────────────────────────────────────────────────────────────────────────────────────
const react = (s: ConfigState): string => {
  const c = configCode(s, true, '@dudko.dev/agent-web-react')
  const d = s.design
  const lang = d.lang !== 'en'
  const labels = labelPairs(s)
  const imports = [
    { from: '@dudko.dev/agent-web-react', names: ['AgentChat', 'useAgent'] },
    ...c.imports,
  ]
  if (lang) imports.push({ from: '@dudko.dev/agent-web-ui/locales', names: ['loadAgentLabels'] })
  const lines = [
    ...importLines(imports),
    "import '@dudko.dev/agent-web-react/styles.css'",
    '',
    ...c.setup,
    configLine(c, true),
  ]
  if (lang || labels.length) {
    const pairs: [string, string][] = lang
      ? [[`...(await loadAgentLabels(${q(d.lang)}))`, ''], ...labels]
      : labels
    lines.push(`const labels = ${obj(pairs)}`)
  }
  const props: string[] = ['controller={agent}', `title=${JSON.stringify(d.title)}`]
  const look = lookAttrs(s)
  if (look.preset) props.push(`preset=${JSON.stringify(look.preset)}`)
  if (look.theme) props.push(`theme=${JSON.stringify(look.theme)}`)
  if (look.skin) props.push(`skin=${JSON.stringify(look.skin)}`)
  if (lang || labels.length) props.push('labels={labels}')
  if (s.parts.history) props.push('history')
  if (s.parts.files) props.push('files={files}')
  for (const [k, v] of partPairs(s, 'options')) props.push(v === 'true' ? k : `${k}={${v}}`)
  const composer = partPairs(s, 'composer')
  if (!s.parts.composer) props.push('composer={false}')
  else if (composer.length)
    props.push(`composer={{ ${composer.map(([k, v]) => `${k}: ${v}`).join(', ')} }}`)
  const style = codeTokens(s).map(([k, v]) => `${q(k)}: ${q(v)}`)
  style.push('height: 640')
  props.push(
    style.length > 1
      ? `style={{\n${style.map((x) => `  ${x},`).join('\n')}\n} as React.CSSProperties}`.replace(
          /\n/g,
          '\n      ',
        )
      : `style={{ ${style[0]} }}`,
  )
  lines.push(
    '',
    'export function Assistant() {',
    '  const agent = useAgent(config)',
    '  return (',
    '    <AgentChat',
    ...props.map((p) => `      ${p}`),
    '    />',
    '  )',
    '}',
  )
  return lines.join('\n')
}

// ── <dd-agent-chat>: what every non-React tab shares ─────────────────────────────────────────
const elementAttrs = (s: ConfigState): string[] => {
  const d = s.design
  const attrs: string[] = [`chat-title=${JSON.stringify(d.title)}`]
  if (d.lang !== 'en') attrs.push(`lang="${d.lang}"`)
  const look = lookAttrs(s)
  if (look.preset) attrs.push(`preset="${look.preset}"`)
  if (look.theme) attrs.push(`theme="${look.theme}"`)
  if (look.skin) attrs.push(`skin="${look.skin}"`)
  return attrs
}

/** The element's object properties besides `config`: `[name, value]` (`files` is the module's). */
const elementProps = (s: ConfigState): [string, string][] => {
  const props: [string, string][] = []
  const options = partPairs(s, 'options')
  if (options.length) props.push(['options', obj(options)])
  const composer = partPairs(s, 'composer')
  if (!s.parts.composer) props.push(['composer', 'false'])
  else if (composer.length) props.push(['composer', obj(composer)])
  if (!s.parts.history) props.push(['history', 'false'])
  if (s.parts.files) props.push(['files', 'files'])
  const labels = labelPairs(s)
  if (labels.length) props.push(['labels', obj(labels)])
  return props
}

const elementCss = (s: ConfigState, selector = 'dd-agent-chat'): string => {
  const t = codeTokens(s)
  t.push(['height', '640px'])
  return `${selector} {\n${t.map(([k, v]) => `  ${k}: ${v};`).join('\n')}\n}`
}

const html = (s: ConfigState): string => {
  const c = configCode(s, false, '@dudko.dev/agent-web')
  const props = elementProps(s)
  return [
    '<style>',
    indent(elementCss(s), '  '),
    '</style>',
    '',
    `<dd-agent-chat id="chat" ${elementAttrs(s).join(' ')}></dd-agent-chat>`,
    '',
    '<script type="module">',
    "  import '@dudko.dev/agent-web-element'",
    ...importLines(c.imports).map((l) => indent(l, '  ')),
    '',
    ...c.setup.map((l) => `  ${l}`),
    indent(configLine(c, false), '  '),
    '',
    "  const chat = document.getElementById('chat')",
    ...props.map(([k, v]) => `  chat.${k} = ${indent(v, '  ').trimStart()}`),
    '  chat.config = config',
    '</script>',
  ].join('\n')
}

/** The module the Vue / Angular / Svelte components import (`./agent`): the config and the rest. */
const agentModule = (s: ConfigState): string => {
  const c = configCode(s, true, '@dudko.dev/agent-web')
  const props = elementProps(s)
  return [
    '// agent.ts',
    ...importLines(c.imports),
    '',
    ...c.setup.map((l) => (l.startsWith('const files') ? `export ${l}` : l)),
    configLine(c, true, true),
    ...props.filter(([k]) => k !== 'files').map(([k, v]) => `export const ${k} = ${v}`),
  ].join('\n')
}

const propNames = (s: ConfigState) => ['config', ...elementProps(s).map(([k]) => k)]

const vue = (s: ConfigState): string => {
  const names = propNames(s)
  return [
    "<!-- Assistant.vue (the Vue plugin: isCustomElement: (tag) => tag === 'dd-agent-chat') -->",
    '<script setup lang="ts">',
    "import '@dudko.dev/agent-web-element'",
    `import { ${names.join(', ')} } from './agent'`,
    '</script>',
    '',
    '<template>',
    '  <dd-agent-chat',
    ...names.map((n) => `    :${n}.prop="${n}"`),
    ...elementAttrs(s).map((a) => `    ${a}`),
    '  />',
    '</template>',
    '',
    '<style scoped>',
    elementCss(s),
    '</style>',
    '',
    agentModule(s),
  ].join('\n')
}

const angular = (s: ConfigState): string => {
  const names = propNames(s)
  const css = elementCss(s, ':host dd-agent-chat')
  return [
    '// assistant.component.ts',
    "import { Component, CUSTOM_ELEMENTS_SCHEMA } from '@angular/core'",
    "import '@dudko.dev/agent-web-element'",
    `import { ${names.join(', ')} } from './agent'`,
    '',
    '@Component({',
    "  selector: 'app-assistant',",
    '  standalone: true,',
    '  schemas: [CUSTOM_ELEMENTS_SCHEMA],',
    '  template: `<dd-agent-chat',
    ...names.map((n) => `    [${n}]="${n}"`),
    ...elementAttrs(s).map((a) => `    ${a}`),
    '  ></dd-agent-chat>`,',
    `  styles: \`\n${indent(css, '    ')}\n  \`,`,
    '})',
    'export class AssistantComponent {',
    ...names.map((n) => `  ${n} = ${n}`),
    '}',
    '',
    agentModule(s),
  ].join('\n')
}

const svelte = (s: ConfigState): string => {
  const names = propNames(s)
  return [
    '<!-- Assistant.svelte -->',
    '<script>',
    "  import '@dudko.dev/agent-web-element'",
    `  import { ${names.join(', ')} } from './agent'`,
    '</script>',
    '',
    `<dd-agent-chat ${names.map((n) => `{${n}}`).join(' ')}`,
    ...elementAttrs(s).map((a) => `  ${a}`),
    '/>',
    '',
    '<style>',
    indent(elementCss(s, ':global(dd-agent-chat)'), '  '),
    '</style>',
    '',
    agentModule(s),
  ].join('\n')
}

export const FRAMEWORKS: { id: Framework; label: string }[] = [
  { id: 'react', label: 'React' },
  { id: 'element', label: '<dd-agent-chat>' },
  { id: 'vue', label: 'Vue' },
  { id: 'angular', label: 'Angular' },
  { id: 'svelte', label: 'Svelte' },
]

export const generate = (s: ConfigState, framework: Framework): string =>
  ({ react, element: html, vue, angular, svelte })[framework](s)
