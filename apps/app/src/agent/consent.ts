import type { ToolPermission } from '@dudko.dev/agent-web'

/**
 * The tools that run without a consent card, by their exact names (the core's
 * `toolApproval.rules`: a rule wins over the mode). Each only ADDS a file the person asked for to
 * the app's own workspace:
 *
 * - `generate_image`: a new file in `/media` (the core refuses a taken name) - at most
 *   `MAX_IMAGES_PER_RUN` a run, and only with an image model the person chose in Settings;
 * - `pdf_to_markdown`, `vectorize_image`: a file derived from one of the workspace, made in the
 *   browser. When what they would write is already there, they ask as `fs_write` of that path
 *   does (`replaceConsent`): a rule here never lets a file be replaced silently.
 *
 * And the memory of the person (the owner's choice, 2026-11-29: "it is local"):
 *
 * - `remember_fact`, `forget_fact`: a short fact about the person in the app's own store on this
 *   device, nothing sent anywhere. Every change goes through `checkFact` (no credential, no card
 *   number, the caps) and is a card in the answer with Undo - the person sees it and takes it
 *   back there, instead of a question before it. Memory off = no tools at all.
 *
 * Nothing else belongs here: `run_js`, `fs_write`, `fs_delete` and every MCP tool go by the mode
 * (`ask-writes` asks). Exact names only - a glob could match a tool of a server added later.
 * `tests/consent.test.ts` pins the list.
 */
export const CONSENT_RULES: Readonly<Record<string, ToolPermission>> = Object.freeze({
  generate_image: 'allow',
  pdf_to_markdown: 'allow',
  vectorize_image: 'allow',
  remember_fact: 'allow',
  forget_fact: 'allow',
})

/** The tool a replaced file is asked as: the consent card shows the path. */
export const REPLACE_TOOL = 'fs_write'
