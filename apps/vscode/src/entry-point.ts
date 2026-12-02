// Where the chat is found (no `vscode` here: `extension.ts` wires it; `tests/entry-point.test.ts`).
// The chat lives in the Secondary Side Bar, which is often closed - and its icon shows only while
// it is open. So: a status bar entry (`dudkoAgent.statusBar`, on by default), the walkthrough, and
// the chat opened once after the install.

/** The global state's mark: the chat was opened once after the install. */
export const WELCOMED_STATE = 'dudkoAgent.welcomed'

/** The status bar entry: shown unless the setting is exactly `false`. */
export const statusBarEntryShown = (setting: unknown): boolean => setting !== false

/**
 * Open the chat by itself only the first time - never again, never in the extension's test runs,
 * and never for someone who set it up already (an update from a version without the mark).
 */
export const shouldOpenOnFirstRun = (
  welcomed: unknown,
  testing: boolean,
  setUp: boolean,
): boolean => !testing && !setUp && welcomed !== true
