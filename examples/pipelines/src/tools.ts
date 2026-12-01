// The native tools a node may name (`tools: ["word_count"]`). A definition names tools; this
// registry is what the names resolve to, together with the MCP servers' tools (`<server>__<tool>`,
// MCP_SERVERS). Small and harmless on purpose: an example. Add yours here.
import type { IAgentConfig } from '@dudko.dev/agent'
import { markReadOnly } from '@dudko.dev/agent'
import { tool } from 'ai'
import { z } from 'zod'

type ToolSet = NonNullable<IAgentConfig['tools']>

export const nativeTools = (): ToolSet => ({
  word_count: markReadOnly(
    tool({
      description: 'Count the words, lines and characters of a text.',
      inputSchema: z.object({ text: z.string().max(200_000) }),
      execute: async ({ text }) => ({
        words: text.split(/\s+/).filter(Boolean).length,
        lines: text ? text.split('\n').length : 0,
        characters: text.length,
      }),
    }),
  ),
  utc_now: markReadOnly(
    tool({
      description: 'The current date and time in UTC (ISO 8601).',
      inputSchema: z.object({}),
      execute: async () => ({ now: new Date().toISOString() }),
    }),
  ),
})

export const NATIVE_TOOL_NAMES = Object.keys(nativeTools())
