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

/** The global state's mark: the "where the chat is" hint was shown once. */
export const WHERE_HINT_STATE = 'dudkoAgent.whereHintShown'

/**
 * Someone who set the chat up before (an update: the chat does not open by itself for them) is told
 * ONCE where it is now - a notification, never a modal, never in a test run - since the Secondary
 * Side Bar is often closed and its icon shows only while it is open.
 */
export const shouldShowWhereHint = (
  hinted: unknown,
  testing: boolean,
  openedNow: boolean,
): boolean => !testing && !openedNow && hinted !== true

/** The keys that open the chat, as this platform writes them. */
export const openChatKeys = (platform: string): string =>
  platform === 'darwin' ? 'Cmd+Alt+A' : 'Ctrl+Alt+A'

/** The hint's words. */
export const whereHintText = (platform: string): string =>
  `Agent: the chat is in the Secondary Side Bar, on the right - closed until you open it. ${openChatKeys(platform)}, Agent in the status bar or the Agent button at the top right of a file opens it.`

/** The status bar entry's tooltip. */
export const entryTooltip = (platform: string): string =>
  `Open the Agent chat (${openChatKeys(platform)}) - in the Secondary Side Bar, on the right`
