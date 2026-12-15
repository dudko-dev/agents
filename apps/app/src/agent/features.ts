import type { Skill } from '@dudko.dev/agent-web'

/**
 * The three tool features of Settings → App and data → Tools, each a switch the person can turn
 * off (all ON by default, `state/settings.ts`):
 *
 * - `runJs` - JavaScript in the sandbox (`run_js`, the core's `sandbox`);
 * - `runSql` - SQLite in memory (`run_sql`, `sql_tables`, `sql_load_file`);
 * - `workspace` - the files in this browser: the `fs_*` tools and every tool that works on a file
 *   of the workspace (`sql_load_file`, `pdf_to_markdown`, `vectorize_image`, `search_files`,
 *   `transcribe_audio`, `make_voice`), the Files panel, and attachments KEPT as files. Off, an
 *   attachment still goes to the model in its message; nothing is deleted (on again, every file
 *   is there).
 *
 * Off means ABSENT: the tool is not given to the agent at all (nor to a helper), its built-in skill
 * is not offered, the consent rules do not name it and the instruction does not mention it.
 */
export interface ToolFeatures {
  runJs: boolean
  runSql: boolean
  workspace: boolean
}

export const ALL_FEATURES: Readonly<ToolFeatures> = Object.freeze({
  runJs: true,
  runSql: true,
  workspace: true,
})

export const RUN_JS_TOOL = 'run_js'
export const SQL_TOOLS = ['run_sql', 'sql_tables', 'sql_load_file'] as const
/**
 * The tools that work on a file of the workspace, besides the `fs_*` ones. Names as strings: this
 * module imports nothing, so Settings can read it without the tools' modules
 * (`tests/features.test.ts` holds `search_files` / `make_voice` equal to their tools' constants).
 */
export const WORKSPACE_TOOLS = [
  'sql_load_file',
  'pdf_to_markdown',
  'vectorize_image',
  'search_files',
  'transcribe_audio',
  'make_voice',
] as const

/** The workspace's own tools are the core's file tools: `fs_list`, `fs_read`, `fs_write`, … */
const isFileTool = (name: string) => name.startsWith('fs_')

/** Whether a tool of this name is one a feature switched off takes away. */
export const isToolOff = (name: string, features: ToolFeatures): boolean =>
  (!features.runJs && name === RUN_JS_TOOL) ||
  (!features.runSql && (SQL_TOOLS as readonly string[]).includes(name)) ||
  (!features.workspace &&
    (isFileTool(name) || (WORKSPACE_TOOLS as readonly string[]).includes(name)))

/** A tool set without the tools of the features that are off (the same object when none is). */
export const withFeatures = <T>(
  tools: Record<string, T>,
  features: ToolFeatures,
): Record<string, T> =>
  allOn(features)
    ? tools
    : Object.fromEntries(Object.entries(tools).filter(([name]) => !isToolOff(name, features)))

/**
 * The names the core must not mount either (its `excludedTools`): `run_js` (the app passes no
 * `sandbox` then, this is the second lock) and the media tool that reads the workspace
 * (`transcribe_audio`: the core's own, or the app's router of that name).
 */
export const excludedFor = (features: ToolFeatures): string[] => [
  ...(features.runJs ? [] : [RUN_JS_TOOL]),
  ...(features.workspace ? [] : ['transcribe_audio']),
]

export const allOn = (features: ToolFeatures): boolean =>
  features.runJs && features.runSql && features.workspace

/** The built-in skill of each feature (`skills/<dir>/SKILL.md`'s `name`). */
export const FEATURE_SKILLS: Readonly<Record<keyof ToolFeatures, string>> = Object.freeze({
  runJs: 'computing-with-run-js',
  runSql: 'computing-with-sql',
  workspace: 'working-with-files-and-documents',
})

/** The built-in skills of the features that are off, by name. */
export const featureSkillsOff = (features: ToolFeatures): string[] =>
  (Object.keys(FEATURE_SKILLS) as (keyof ToolFeatures)[])
    .filter((feature) => !features[feature])
    .map((feature) => FEATURE_SKILLS[feature])

/** The built-in skills of the features that are on: a feature off has no skill to offer. */
export const builtinSkillsFor = <S extends Pick<Skill, 'name'>>(
  builtin: readonly S[],
  features: ToolFeatures,
): S[] => {
  const off = new Set(featureSkillsOff(features))
  return builtin.filter((s) => !off.has(s.name))
}

/** A short key of the switches, for the agent's rebuild (`use-app-agent`'s deps). */
export const featuresKey = (features: ToolFeatures): string =>
  `${features.runJs ? 'js' : 'no-js'},${features.runSql ? 'sql' : 'no-sql'},${features.workspace ? 'files' : 'no-files'}`
