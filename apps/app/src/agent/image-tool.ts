import { z } from 'zod'
import {
  createMedia,
  defineTool,
  GENERATE_IMAGE_TOOL,
  MEDIA_MAX_PROMPT_CHARS,
  MediaError,
  type AgentTool,
  type MediaFitReference,
  type MediaImageModel,
  type VirtualFileSystem,
} from '@dudko.dev/agent-web'
import type { RunLedger } from '../capabilities/ledger.ts'
import { backendLine, decideUse, USE_CHOICES, type UseChoice } from '../capabilities/policy.ts'
import { of, type Backend, type CapabilityRegistry } from '../capabilities/registry.ts'

/**
 * `generate_image` over EVERY image model that can run now (the capability registry), not the one
 * of Settings only: the app's tool of that name (a host tool wins over the core's), with the
 * core's own media tool per backend underneath - its budget, its checks of the prompt and the
 * reference pictures, the file it writes to /media, the picture shown to the chat model once.
 *
 * Each call is decided by the policy (`capabilities/policy.ts`' `decideUse`) over the registry AS
 * IT IS NOW and the person's own words and picks in this run (`ledger.ts`): `model` picks one by
 * its id; without it, what the person named, else the Settings default. A refusal is the tool's
 * error, in words for the model (ask, download, setup, unknown): nothing is called, nothing is
 * paid. The result says who made the picture and whether it used the key's quota.
 */

export interface ImageRouterOptions {
  /** The registry now (`registrySnapshot`): read at every call. */
  registry: () => CapabilityRegistry
  /** The person's words and picks in the run a call belongs to (`runs.ts`). */
  ledgerOf: (toolOptions: unknown) => RunLedger
  /** The image model of a backend (a provider's with its key, or the device's); undefined: cannot. */
  build: (backend: Backend) => Promise<MediaImageModel | undefined>
  files: VirtualFileSystem
  fitReference?: MediaFitReference
  maxCalls: number
  /** One call's bound for a backend (the device takes minutes). */
  timeoutMs: (backend: Backend) => number | undefined
  /** The run has `ask_user` (absent: yes): off, neither the description nor a refusal names it. */
  asks?: boolean
}

/** Who made a picture, as the result tells the model. */
export interface MadeBy {
  id: string
  label: string
  where: 'cloud' | "the person's own server" | 'this device'
  cost: "paid with the key's image quota" | 'free'
}

export const madeByOf = (b: Backend): MadeBy => ({
  id: b.id,
  label: b.label,
  where:
    b.kind === 'cloud' ? 'cloud' : b.kind === 'server' ? "the person's own server" : 'this device',
  cost: b.billing === 'paid' ? "paid with the key's image quota" : 'free',
})

export const imageRouterDescription = (asks: boolean): string =>
  "Generate ONE image from a text prompt with an image model; the file is saved in the workspace folder /media and shown to the user, and you get back its path and which model made it (and whether it cost the key's quota). " +
  'model: the id of an image model from "Image models now" in the STATE; leave it out for the Settings default. ' +
  'choice: whose choice the model is (left out: "default") - "default" (the user did not ask for any model: the Settings default), "user-named" (the user asked for this model or kind in their own words, in any language: put those words, copied exactly from their message, in quote)' +
  (asks ? ' or "user-picked" (the user picked it in your ask_user question)' : '') +
  '. The call is checked against what the user really wrote and picked. ' +
  'If the user asked for a model or a kind that is not available, the call is refused with what IS available: then tell them and ask' +
  (asks ? ' with ask_user' : '') +
  ' before using anything else. ' +
  'images (optional): paths of reference pictures in the workspace, for a model that takes them. ' +
  "A cloud model costs money each call and a run has a small budget of media calls: generate only what the user asked for. The prompt is sent to the model's service (a cloud provider, the user's server, or nobody for a model on this device)."

/** The `generate_image` that routes by the registry. */
export const createImageRouter = (o: ImageRouterOptions): AgentTool => {
  // One core media tool per backend, built at its first use (and again for a new registry entry).
  const inner = new Map<string, Promise<AgentTool | undefined>>()
  const toolOf = (b: Backend): Promise<AgentTool | undefined> => {
    const key = `${b.id}|${b.image?.references ? 'refs' : 'text'}`
    let t = inner.get(key)
    if (!t) {
      t = (async () => {
        const model = await o.build(b)
        if (!model) return undefined
        const timeoutMs = o.timeoutMs(b)
        const media = await createMedia({
          media: {
            imageModel: model,
            imageInputs: Boolean(b.image?.references),
            ...(o.fitReference ? { fitReference: o.fitReference } : {}),
            files: o.files,
            maxCalls: o.maxCalls,
            ...(timeoutMs ? { timeoutMs } : {}),
          },
        })
        return media?.tools[GENERATE_IMAGE_TOOL]
      })().catch(() => undefined)
      inner.set(key, t)
      // A failed build is not kept: the next call tries again (a key put back).
      void t.then((x) => x || inner.delete(key))
    }
    return t
  }

  const asks = o.asks !== false
  return defineTool({
    description: imageRouterDescription(asks),
    inputSchema: z.object({
      prompt: z.string().min(1).max(MEDIA_MAX_PROMPT_CHARS).describe('What the image shows'),
      model: z
        .string()
        .optional()
        .describe(
          'The id of an image model from "Image models now" in the STATE; absent: the Settings default',
        ),
      choice: z
        .enum(USE_CHOICES as unknown as [UseChoice, ...UseChoice[]])
        // Left out it is "default" - the most restrictive: only the Settings default runs. So a call
        // that does not say whose choice it is can never reach another model, paid or free.
        .optional()
        .describe(
          asks
            ? 'Whose choice the model is: "default" (also when left out), "user-named" (with quote) or "user-picked" (after ask_user)'
            : 'Whose choice the model is: "default" (also when left out) or "user-named" (with quote)',
        ),
      quote: z
        .string()
        .optional()
        .describe(
          'For "user-named": the user\'s own words naming the model, copied exactly from their message',
        ),
      size: z.string().optional().describe('Optional size, "WIDTHxHEIGHT", e.g. "1024x1024"'),
      aspectRatio: z.string().optional().describe('Optional aspect ratio, e.g. "16:9"'),
      // No .max(): a schema bound some providers refuse; the core counts them.
      images: z
        .array(z.string())
        .optional()
        .describe(
          'Optional: paths of reference pictures in the workspace, e.g. ["/attachments/photo.jpg"]',
        ),
    }),
    promptHint:
      '{ prompt: string, choice: "default" | "user-named" | "user-picked", model?: "device:flux2-klein-4b", quote?: "the user\'s words", size?: "1024x1024", aspectRatio?: "16:9", images?: ["/attachments/photo.jpg"] }',
    execute: async ({ model, choice, quote, ...args }, options) => {
      const registry = o.registry()
      const ledger = o.ledgerOf(options)
      const decision = decideUse(registry, 'image', {
        ...(model !== undefined ? { requested: model } : {}),
        choice: choice ?? 'default',
        ...(quote !== undefined ? { quote } : {}),
        said: ledger.said(),
        choices: ledger.choices(),
        asks,
      })
      if (!decision.ok) throw new MediaError(`${GENERATE_IMAGE_TOOL}: ${decision.message}`)
      const backend = decision.backend
      const tool = await toolOf(backend)
      if (!tool?.execute)
        throw new MediaError(
          `${GENERATE_IMAGE_TOOL}: ${backend.label} cannot be used now (its key or model is missing). Available: ${of(
            registry,
            'image',
          )
            .filter((b) => b.state.s === 'ready')
            .map(backendLine)
            .join('; ')}`,
        )
      const saved = (await tool.execute(args, options as never)) as Record<string, unknown>
      return {
        ...saved,
        madeBy: madeByOf(backend),
        say: `Tell the user this picture was made by ${backend.label} (${madeByOf(backend).where}, ${madeByOf(backend).cost}).`,
      }
    },
  })
}

/** "Image models now", for the STATE of every request (`describeState`): read at each run. */
export const imageModelsNow = (registry: CapabilityRegistry): string => {
  const list = of(registry, 'image')
  if (!list.length) return ''
  const shown = [
    ...list.filter((b) => b.kind !== 'cloud' || b.isDefault),
    // A cloud provider lists many: the default and a few more.
    ...list.filter((b) => b.kind === 'cloud' && !b.isDefault).slice(0, 4),
  ]
  return (
    'Image models now (the truth NOW - it wins over anything said earlier in this conversation; ' +
    '"local" / "on this device" means one of these with "on this device", never the chat model):\n' +
    shown.map((b) => `- ${backendLine(b)}${b.note ? ` (${b.note})` : ''}`).join('\n')
  )
}
