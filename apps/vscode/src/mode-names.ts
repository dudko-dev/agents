// The chat's modes by name: what the picker and `/mode` show (`webview/main.ts`), what the host
// keeps and checks (`protocol.ts`). Pure - no tool, no Node: the webview's bundle imports it. What
// each mode does is `modes.ts`.

export const WORK_MODES = ['write', 'fix-test', 'review', 'study'] as const
export type WorkMode = (typeof WORK_MODES)[number]
export const DEFAULT_WORK_MODE: WorkMode = 'write'
export const isWorkMode = (v: unknown): v is WorkMode =>
  typeof v === 'string' && (WORK_MODES as readonly string[]).includes(v)

export const MODE_LABELS: Record<WorkMode, string> = {
  write: 'Write code',
  'fix-test': 'Fix a failing test',
  review: 'Review',
  study: 'Study the project',
}

/** The mode's words for the person (the picker, the `/mode` command). */
export const MODE_HINTS: Record<WorkMode, string> = {
  write: 'Reads, edits files, runs commands and git - every change asked.',
  'fix-test': 'Runs the tests, reads the failure, proposes the fix as diffs, runs them again.',
  review: "Reviews the branch's diff or the staged changes; findings as comments. Changes nothing.",
  study: 'Reads the project and explains its architecture; a .md file only if you ask.',
}
