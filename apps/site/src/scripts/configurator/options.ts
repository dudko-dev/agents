// What the configurator can change, and the defaults it starts from. Pure data: the controls
// (mount.ts), the preview and the code (codegen.ts) all read the same `ConfigState`.

export type Framework = 'react' | 'element' | 'vue' | 'angular' | 'svelte'
export type Skin = 'default' | 'glass'
export type Theme = 'dark' | 'light' | 'auto'
export type Density = 'compact' | 'default' | 'roomy'
export type Approval = 'ask-writes' | 'ask-all' | 'autopilot' | 'read-only'
export type Mode = 'plan' | 'orchestrator' | 'auto'
export type Provider = 'google' | 'anthropic' | 'openai'

/** A switch of the Parts tab: where it goes in the code, its default, what it shows. */
export interface PartSwitch {
  key: string
  /** `options` (a show* prop of <AgentChat>), `composer` (composer.<key>), `root` (a prop). */
  where: 'options' | 'composer' | 'root'
  def: boolean
  group: string
  hint: string
}

export const PARTS: PartSwitch[] = [
  { key: 'showStatus', where: 'options', def: true, group: 'Header', hint: 'the status dot' },
  {
    key: 'showTotalUsage',
    where: 'options',
    def: true,
    group: 'Header',
    hint: 'tokens of the conversation',
  },
  {
    key: 'history',
    where: 'root',
    def: true,
    group: 'Header',
    hint: 'saved chats and their panel',
  },
  {
    key: 'showChatSearch',
    where: 'options',
    def: true,
    group: 'Header',
    hint: 'search in the chats panel',
  },
  {
    key: 'files',
    where: 'root',
    def: true,
    group: 'Header',
    hint: 'the workspace and its Files panel',
  },
  {
    key: 'showFileSearch',
    where: 'options',
    def: true,
    group: 'Header',
    hint: 'search in the Files panel',
  },
  {
    key: 'showActivity',
    where: 'options',
    def: true,
    group: 'Transcript',
    hint: 'the plan and steps of each answer',
  },
  {
    key: 'activityOpen',
    where: 'options',
    def: false,
    group: 'Transcript',
    hint: 'keep finished activity open',
  },
  {
    key: 'showToolCalls',
    where: 'options',
    def: true,
    group: 'Transcript',
    hint: 'each tool call in a step',
  },
  {
    key: 'showThoughts',
    where: 'options',
    def: true,
    group: 'Transcript',
    hint: 'step and answer thoughts',
  },
  {
    key: 'showUsage',
    where: 'options',
    def: true,
    group: 'Transcript',
    hint: 'tokens per answer and call',
  },
  {
    key: 'showNotes',
    where: 'options',
    def: true,
    group: 'Transcript',
    hint: 'notes under the steps',
  },
  {
    key: 'showSearchResults',
    where: 'options',
    def: true,
    group: 'Transcript',
    hint: 'web_search results',
  },
  {
    key: 'showMedia',
    where: 'options',
    def: true,
    group: 'Transcript',
    hint: 'generated pictures and audio',
  },
  {
    key: 'showFileChips',
    where: 'options',
    def: true,
    group: 'Transcript',
    hint: 'files an answer wrote',
  },
  {
    key: 'showSubagents',
    where: 'options',
    def: true,
    group: 'Transcript',
    hint: 'the subagent tree',
  },
  {
    key: 'showQuestions',
    where: 'options',
    def: true,
    group: 'Cards',
    hint: "the model's questions",
  },
  {
    key: 'showContext',
    where: 'options',
    def: false,
    group: 'Cards',
    hint: 'context meter above the composer',
  },
  { key: 'composer', where: 'root', def: true, group: 'Composer', hint: 'the message box itself' },
  {
    key: 'showApprovalMode',
    where: 'composer',
    def: true,
    group: 'Composer',
    hint: 'the consent mode chip',
  },
  { key: 'showTimer', where: 'composer', def: true, group: 'Composer', hint: 'the run timer' },
  { key: 'showAgents', where: 'composer', def: true, group: 'Composer', hint: 'running subagents' },
  {
    key: 'showCommands',
    where: 'composer',
    def: true,
    group: 'Composer',
    hint: 'the "/" commands button',
  },
  {
    key: 'textOnly',
    where: 'composer',
    def: false,
    group: 'Composer',
    hint: 'no files, images or voice',
  },
]

export interface StageModel {
  provider: Provider
  model: string
}

export const MODELS: Record<Provider, string[]> = {
  google: ['gemini-3.5-flash', 'gemini-3.5-pro', 'gemini-3.5-flash-lite'],
  anthropic: ['claude-sonnet-5', 'claude-opus-5', 'claude-haiku-5'],
  openai: ['gpt-5.5', 'gpt-5.5-mini', 'gpt-5.5-nano'],
}

export interface ConfigState {
  parts: Record<string, boolean>
  design: {
    skin: Skin
    theme: Theme
    accent: string
    bg: string
    fg: string
    radius: number
    density: Density
    font: string
    lang: string
    title: string
    /** Every other token the Design tab set (`--awr-*` → value), over the quick choices above. */
    tokens: Record<string, string>
    /**
     * The preset the look starts from (its id; '' for none): the chat's `preset`, under the
     * choices and `tokens` made since - kept until another preset or a reset of the look.
     */
    preset: string
  }
  agent: {
    planner: StageModel
    executor: StageModel
    synthesizer: StageModel
    files: boolean
    tools: boolean
    mcp: boolean
    skills: boolean
    webSearch: boolean
    images: boolean
    memory: boolean
    askUser: boolean
    approval: Approval
    mode: Mode
    maxToolCalls: number
    maxIterations: number
    maxTotalTokens: number
  }
  labels: Record<string, string>
}

/** The accent / background / text the site's own dark look gives the chat (the support chat's). */
export const SITE_COLOURS = { accent: '#2f9fe0', bg: '#0b101a', fg: '#e8ecf3' }

export const FONTS: { id: string; label: string; css: string }[] = [
  { id: 'system', label: 'System UI', css: '' },
  { id: 'serif', label: 'Serif', css: "Georgia, 'Times New Roman', serif" },
  { id: 'rounded', label: 'Rounded', css: "ui-rounded, 'SF Pro Rounded', system-ui, sans-serif" },
  { id: 'mono', label: 'Monospace', css: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
]

/** `--awr-density` per choice: it scales the chat's paddings and gaps (1 is the default). */
export const DENSITY: Record<Density, number> = { compact: 0.75, default: 1, roomy: 1.25 }

export const defaultState = (): ConfigState => ({
  parts: Object.fromEntries(PARTS.map((p) => [p.key, p.def])),
  design: {
    skin: 'default',
    theme: 'dark',
    accent: '',
    bg: '',
    fg: '',
    radius: 12,
    density: 'default',
    font: 'system',
    lang: 'en',
    title: 'Assistant',
    tokens: {},
    preset: '',
  },
  agent: {
    planner: { provider: 'google', model: 'gemini-3.5-pro' },
    executor: { provider: 'google', model: 'gemini-3.5-flash' },
    synthesizer: { provider: 'google', model: 'gemini-3.5-flash' },
    files: true,
    tools: true,
    mcp: false,
    skills: false,
    webSearch: true,
    images: true,
    memory: false,
    askUser: true,
    approval: 'ask-writes',
    mode: 'plan',
    maxToolCalls: 40,
    maxIterations: 8,
    maxTotalTokens: 0,
  },
  labels: {},
})

/** The labels the Labels tab lists first: the words a host changes most. */
export const COMMON_LABELS = [
  'emptyState',
  'placeholder',
  'send',
  'stop',
  'planned',
  'approvalLead',
  'approve',
  'alwaysAllow',
  'deny',
  'history',
  'newChat',
  'files',
]

/** The token each quick choice of the Design tab writes (a token control of the same name wins). */
export const QUICK_TOKENS = {
  accent: '--awr-accent',
  bg: '--awr-bg',
  fg: '--awr-fg',
  radius: '--awr-radius',
  font: '--awr-font',
  density: '--awr-density',
} as const
