import type { ToolPermission } from '@dudko.dev/agent-web'
import { ALL_FEATURES, isToolOff, type ToolFeatures } from './features.ts'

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
 * And the assistant's own memory (the owner's choice, 2026-11-29: "it is local"):
 *
 * - `remember_fact`, `forget_fact`: a short note in the app's own store on this device, nothing
 *   sent anywhere. Every change goes through `checkFact` (no credential, no card number, the
 *   caps) and is a card in the answer with Undo - the person sees it and takes it back there,
 *   instead of a question before it;
 * - `save_skill`, `forget_skill`: the core's notebook - a lesson the assistant writes down for
 *   itself, in the app's lesson store on this device (`memory/lesson-store.ts`), nothing sent
 *   anywhere. Checked by the core (no credential, the sizes, the cap, a host's skill never
 *   overwritten) and again by the store (`checkLesson`), and a card in the answer with Undo, the
 *   same way. A lesson is knowledge, never policy: it changes no rule, tool or limit.
 * Memory off = none of the four at all. Helpers (`ask_model`) never have them.
 *
 * And `make_voice` (the owner's call, 2026-12-06: "a recording in the chat plus an explicit
 * instruction is enough"): a voice for read aloud made on the person's OWN server from a recording
 * THEY attached or recorded in this chat, when they ask for it - its own guard refuses any other
 * clip before anything is sent (`voice-clone/tool.ts`, `PersonClips`), and the answer carries its
 * record ("Made voice … from your recording on …"). Mounted only with the local server connected.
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
  save_skill: 'allow',
  forget_skill: 'allow',
  make_voice: 'allow',
})

/** The tool a replaced file is asked as: the consent card shows the path. */
export const REPLACE_TOOL = 'fs_write'

/**
 * The agent's `toolApproval.rules`: the person's per-tool choices for their MCP servers
 * (`McpSnapshot.rules`, built by `mcp/permissions.ts`) with `CONSENT_RULES` over them. The second
 * guard of that boundary: a server's rule is ONE exact `server__tool` name (it has the `__` no
 * tool of the app or the core has, and no `*`), never one of the run's own tools (`own`), never
 * a name of `CONSENT_RULES` - so no choice in Settings touches a built-in. `tests/consent.test.ts`.
 * A tool a feature switched off takes away (`features.ts`: the workspace off takes
 * `pdf_to_markdown` / `vectorize_image`) is not named at all: a rule for a tool that is not there.
 */
export const agentRules = (
  mcp: Readonly<Record<string, ToolPermission>>,
  own: Iterable<string>,
  features: ToolFeatures = ALL_FEATURES,
): Record<string, ToolPermission> => {
  const mine = new Set(own)
  const out: Record<string, ToolPermission> = {}
  for (const [name, permission] of Object.entries(mcp)) {
    if (!name.includes('__') || name.startsWith('__') || name.includes('*')) continue
    if (mine.has(name) || Object.hasOwn(CONSENT_RULES, name)) continue
    if (permission !== 'allow' && permission !== 'ask' && permission !== 'deny') continue
    out[name] = permission
  }
  return { ...out, ...consentRulesFor(features) }
}

/** `CONSENT_RULES` without the tools of the features that are off. */
export const consentRulesFor = (features: ToolFeatures): Record<string, ToolPermission> =>
  Object.fromEntries(Object.entries(CONSENT_RULES).filter(([name]) => !isToolOff(name, features)))
