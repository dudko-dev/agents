// A test run's result as the chat shows it (`run_tests`): passed or failed, the counts the
// runner printed, the first places of failures. Pure, no `vscode`, no DOM: the webview bundles it
// (`webview/main.ts` draws it under the answer), the tool computes the counts with it
// (`tools/command-tools.ts`), and `tests/test-run.test.ts` reads both.

export interface TestCounts {
  passed?: number
  failed?: number
}

/** How many failure places the chat lists (the model gets up to 20). */
export const SHOWN_FAILURES = 5

const last = (text: string, re: RegExp): number | undefined => {
  let found: number | undefined
  for (const m of text.matchAll(re)) found = Number(m[1])
  return found
}

/**
 * The counts a test runner printed, read from its summary (the last one wins): vitest / jest
 * (`Tests  1 failed | 3 passed`), node:test / TAP (`# pass 3`, `# fail 1`), pytest
 * (`1 failed, 3 passed`), mocha (`3 passing`, `1 failing`), go / cargo (`test result: … 3 passed;
 * 1 failed`). Undefined when it printed none.
 */
export const testCounts = (output: string): TestCounts | undefined => {
  const passed =
    last(output, /^# pass (\d+)\s*$/gm) ??
    last(output, /\b(\d+) (?:passed|passing)\b/g) ??
    last(output, /^ok (\d+) /gm)
  const failed =
    last(output, /^# fail (\d+)\s*$/gm) ?? last(output, /\b(\d+) (?:failed|failing)\b/g)
  if (passed === undefined && failed === undefined) return undefined
  return {
    ...(passed !== undefined ? { passed } : {}),
    ...(failed !== undefined ? { failed } : {}),
  }
}

export interface TestRunView {
  state: 'passed' | 'failed' | 'stopped' | 'timed out' | 'error'
  /** "1 failed · 3 passed", or the exit code when it printed no counts. */
  summary: string
  /** The first failure places (`src/a.test.ts:12`). */
  failures: string[]
  /** How many more places there were. */
  more: number
}

const count = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : undefined

/** The tool's result (data: checked here, never trusted to have a shape) → what the chat shows. */
export const testRunView = (output: unknown): TestRunView | undefined => {
  if (!output || typeof output !== 'object') return undefined
  const o = output as Record<string, unknown>
  if (typeof o.passed !== 'boolean') return undefined
  const state: TestRunView['state'] = o.timedOut
    ? 'timed out'
    : o.stopped
      ? 'stopped'
      : typeof o.error === 'string'
        ? 'error'
        : o.passed
          ? 'passed'
          : 'failed'
  const c = o.counts && typeof o.counts === 'object' ? (o.counts as Record<string, unknown>) : {}
  const failed = count(c.failed)
  const passed = count(c.passed)
  const parts = [
    failed !== undefined ? `${failed} failed` : '',
    passed !== undefined ? `${passed} passed` : '',
  ].filter(Boolean)
  const exit = typeof o.exitCode === 'number' ? `exit code ${o.exitCode}` : ''
  const places = (Array.isArray(o.failures) ? o.failures : [])
    .map((f) => {
      const p = f as Record<string, unknown>
      return typeof p?.path === 'string' && count(p.line) !== undefined
        ? `${p.path.slice(0, 200)}:${p.line as number}`
        : undefined
    })
    .filter((s): s is string => !!s)
  return {
    state,
    summary: parts.length ? parts.join(' · ') : exit,
    failures: places.slice(0, SHOWN_FAILURES),
    more: Math.max(0, places.length - SHOWN_FAILURES),
  }
}
