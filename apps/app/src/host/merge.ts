import type { ToolPermission } from '@dudko.dev/agent-web'
import { TIERS } from '../models/families.ts'
import type { RolePicks } from '../models/rank.ts'
import type { ProviderId } from '../providers/types.ts'

/**
 * How a host's part of a run (`AppHost.useRunTools`) joins the app's. Pure: `tests/host.test.ts`.
 */

/**
 * The run's consent rules with the host's over them: for the host's own tool names the HOST
 * decides (the Chrome extension's `tabs_close` / `windows_close` ask every time, in any mode) -
 * no rule of the app's, and no choice of the person's for an MCP server, can loosen one.
 */
export const withHostRules = (
  app: Readonly<Record<string, ToolPermission>>,
  hosted: Readonly<Record<string, ToolPermission>> | undefined,
): Record<string, ToolPermission> => ({ ...app, ...hosted })

/** The system instruction with the host's paragraph after it (both run-stable). */
export const withHostInstruction = (app: string, hosted: string | undefined): string =>
  hosted?.trim() ? `${app}\n\n${hosted.trim()}` : app

/**
 * The providers whose AI SDK adapters carry a picture inside a TOOL RESULT to the model (a file
 * part): Gemini, Claude and OpenAI's Responses API. The OpenAI-compatible and Chat Completions
 * adapters (OpenRouter, DeepSeek, Qwen, Kimi, a local server) turn it into JSON text.
 */
export const PICTURES_IN_TOOL_RESULTS: readonly ProviderId[] = ['google', 'anthropic', 'openai']

/**
 * Whether every model of the run gets a picture a host's tool returns (a page's screenshot):
 * each of the three roles on such a provider and none known not to read images. Unknown roles
 * (no picks yet): no.
 */
export const seesToolPictures = (picks: RolePicks | undefined): boolean =>
  Boolean(picks) &&
  TIERS.every(
    (t) =>
      PICTURES_IN_TOOL_RESULTS.includes(picks![t].provider) && picks![t].model.vision !== false,
  )
