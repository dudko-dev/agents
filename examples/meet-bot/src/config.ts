import { readFileSync } from 'node:fs'
import { z } from 'zod'
import type { IMcpServerConfig, ProviderType, ToolPermission } from '@dudko.dev/agent'
import type { KnownCaller } from './people.ts'
import { WORDS, type Words } from './words.ts'

/**
 * The config file (JSON). A secret is never in it: a key is named by its environment variable
 * (`keyEnv`), and `${NAME}` in the settings of an MCP server is that variable's value. What is
 * unknown or missing stops the server at the start, with the place in the file.
 */

const id = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/, 'small letters, digits, "-" and "_"')
const env = z.string().regex(/^[A-Z][A-Z0-9_]*$/, 'the NAME of an environment variable')
const hash = z.string().regex(/^[0-9a-f]{64}$/, 'the SHA-256 that `pnpm token` prints')

/** The bot's name: also what it joins as, so nothing that hides or imitates. */
export const botName = z
  .string()
  .regex(/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .'-]{0,39}$/u, 'letters, digits, spaces; at most 40')

// "a" and "a__b" would share the prefix of their tools' names.
const serverName = z
  .string()
  .regex(/^[A-Za-z0-9-]{1,30}$/, 'letters, digits and "-" (it begins the names of its tools)')
// The rest of a server's settings are the core's (`IMcpServerConfig`), passed on as they are.
const mcpServer = z.union([
  z.looseObject({ url: z.url({ protocol: /^https?$/ }) }),
  z.looseObject({ command: z.string().min(1) }),
])

const file = z.strictObject({
  name: botName,
  /** Other spellings of the name: how speech recognition writes it in your language. */
  alsoHeardAs: z.array(z.string().min(1).max(40)).max(20).default([]),
  /** BCP-47 with a region: what the calls are held in. */
  lang: z.string().regex(/^[a-z]{2,3}-[A-Z]{2}$/, 'a language with a region, as "en-US"'),
  maxCalls: z.int().min(1).max(20).default(2),
  /** How long it waits to be admitted. */
  waitMinutes: z.number().min(0.1).max(60).default(5),
  maxMinutes: z.number().min(0.1).max(600).default(120),
  silenceMinutes: z.number().min(0.1).max(120).default(10),
  /** After its own words, how long others may go on without its name. */
  exchangeSeconds: z.number().min(0).max(60).default(8),
  /** Between saying what cannot be undone and doing it. */
  pauseSeconds: z.number().min(1).max(60).default(4),
  /** Keep the words of a call, in memory, for the person who sent the link. */
  transcript: z.boolean().default(false),
  /** How long an ended call can still be looked at. */
  keepEndedMinutes: z.number().min(0).max(1440).default(60),
  people: z.array(z.strictObject({ id, tokenSha256: hash })).min(1),
  operators: z.array(z.strictObject({ id, tokenSha256: hash })).default([]),
  receivers: z
    .array(z.strictObject({ id, tokenSha256: hash, for: z.array(id).min(1) }))
    .default([]),
  voice: z.strictObject({
    provider: z.literal('gemini-live'),
    keyEnv: env,
    model: z.string().optional(),
    voice: z.string().optional(),
  }),
  /** The tasks' model. Without it the bot only talks. */
  agent: z
    .strictObject({
      provider: z.string().min(1),
      model: z.string().min(1),
      keyEnv: env.optional(),
      baseURL: z.url().optional(),
      maxTokensPerTask: z.int().min(1000).default(300_000),
      maxTasksAtOnce: z.int().min(1).max(10).default(3),
    })
    .optional(),
  mcpServers: z.record(serverName, mcpServer).default({}),
  /** The core's own settings, in its one mode a call has. */
  toolApproval: z
    .strictObject({
      mode: z.literal('autopilot').default('autopilot'),
      rules: z.record(z.string().min(1), z.enum(['allow', 'ask', 'deny'])).default({}),
    })
    .default({ mode: 'autopilot', rules: {} }),
  words: z
    .strictObject(
      Object.fromEntries(
        Object.entries(WORDS.en).map(([key, own]) => [
          key,
          // What the built-in sentence tells - the action, the name - its replacement tells too.
          z
            .string()
            .refine(
              (text) =>
                text.trim() && (own.match(/\{\w+\}/g) ?? []).every((p: string) => text.includes(p)),
              `a sentence with ${own.match(/\{\w+\}/g)?.join(' and ') ?? 'words in it'}`,
            )
            .optional(),
        ]),
      ),
    )
    .default({}),
})

export interface Config extends Omit<
  z.output<typeof file>,
  'people' | 'operators' | 'receivers' | 'words'
> {
  callers: KnownCaller[]
  people: ReadonlySet<string>
  toolApproval: { mode: 'autopilot'; rules: Record<string, ToolPermission> }
  words: Partial<Words>
  agentSettings?: { providerType: ProviderType; model: string; apiKey?: string; baseURL?: string }
  servers: Record<string, IMcpServerConfig>
  voiceKey: string
}

export const parseConfig = (
  value: unknown,
  environment: Record<string, string | undefined>,
): Config => {
  const read = file.safeParse(value)
  if (!read.success) throw new Error(`The config is wrong:\n${z.prettifyError(read.error)}`)
  const { people, operators, receivers, words, ...rest } = read.data
  const variable = (name: string): string => {
    const found = environment[name]
    if (!found) throw new Error(`The config needs the environment variable ${name}`)
    return found
  }
  const callers: KnownCaller[] = [
    ...people.map((p) => ({ caller: { kind: 'person', id: p.id } as const, ...p })),
    ...operators.map((p) => ({ caller: { kind: 'operator', id: p.id } as const, ...p })),
    ...receivers.map((p) => ({
      caller: { kind: 'receiver', id: p.id, for: p.for } as const,
      ...p,
    })),
  ].map(({ caller, tokenSha256 }) => ({ caller, tokenSha256 }))
  const ids = new Set(people.map((p) => p.id))
  if (ids.size !== people.length) throw new Error('Two people have one id')
  if (new Set(callers.map((c) => c.tokenSha256)).size !== callers.length) {
    throw new Error('Two callers have one token: everyone needs their own')
  }
  for (const receiver of receivers) {
    for (const person of receiver.for) {
      if (!ids.has(person)) throw new Error(`The receiver ${receiver.id} is for nobody: ${person}`)
    }
  }
  if (Object.keys(rest.mcpServers).length && !rest.agent) {
    throw new Error('"mcpServers" need "agent": the model that uses their tools')
  }
  const expand = <T>(part: T): T =>
    JSON.parse(JSON.stringify(part), (_key, v: unknown) =>
      typeof v === 'string'
        ? v.replace(/\$\{([A-Z][A-Z0-9_]*)\}/g, (_, n: string) => variable(n))
        : v,
    ) as T
  const { agent } = rest
  return {
    ...rest,
    callers,
    people: ids,
    words: words as Partial<Words>,
    servers: expand(rest.mcpServers) as Record<string, IMcpServerConfig>,
    voiceKey: variable(rest.voice.keyEnv),
    ...(agent && {
      agentSettings: {
        providerType: agent.provider as ProviderType,
        model: agent.model,
        ...(agent.keyEnv && { apiKey: variable(agent.keyEnv) }),
        ...(agent.baseURL && { baseURL: agent.baseURL }),
      },
    }),
  }
}

export const readConfig = (path: string): Config => {
  let value: unknown
  try {
    value = JSON.parse(readFileSync(path, 'utf8'))
  } catch (err) {
    throw new Error(`Cannot read the config ${path}: ${(err as Error).message}`)
  }
  return parseConfig(value, process.env)
}
