import './zod-config.ts'
import { z } from 'zod'
import { DOC_TAG, REF_PATTERN } from './page/refs.ts'
import { MAX_SITE_INPUT_CHARS, SITE_TOOL_NAME } from './webmcp.ts'
import { STORE_EDITION } from './edition.ts'

/**
 * The service worker's operations on PAGES (stage 2), each with a STRICT schema, checked where
 * they are acted on (`protocol.ts`). The panel's page tools (`page-tools.ts`) send them after the
 * consent gate; the model's own inputs are `PAGE_TOOL_INPUTS` - most are these, a few (the
 * picture's coordinates) are mapped by the panel first.
 */

const tabId = z.number().int().nonnegative().describe('A tab id from tabs_list / tabs_get_active')
export const ref = z
  .string()
  .regex(REF_PATTERN)
  .describe('An element ref from page_snapshot, like "e12-k3f9q" (valid for that page only)')
/** The document the consent card named (`dom.ts` `DOC_TAG`): checked again right before acting. */
export const doc = z.string().regex(DOC_TAG)
/**
 * What had the focus when the person was asked (`page_focused`): its ref (null: nothing) and
 * whether it was treated as a secret field. Checked again right before the keys are sent.
 */
const focus = z.object({ ref: ref.nullable(), secret: z.boolean() }).strict()
const webUrl = z
  .string()
  .max(2048)
  .describe('An http(s) address. Browser pages (chrome://), extension pages and stores are refused')
/** Coordinates in CSS px of the viewport (the worker's); the model's are picture pixels. */
const cssX = z.number().finite().min(-10_000).max(100_000)
const cssY = z.number().finite().min(-10_000).max(100_000)

export const MAX_TYPED_CHARS = 5000
/** The most code `page_run_js` runs in one call. */
export const MAX_CODE_CHARS = 8000
export const KEYS = [
  'Enter',
  'Tab',
  'Escape',
  'Backspace',
  'Delete',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Space',
] as const

export const PAGE_OP_SCHEMAS = {
  /** The tab and, with a ref, the element: what a consent card shows. */
  page_target: z.object({ tabId, ref: ref.optional() }).strict(),
  // Every read, like every action, names the document the person was asked about (`doc`).
  page_focused: z.object({ tabId, doc }).strict(),
  page_snapshot: z.object({ tabId, doc, maxChars: z.number().int().min(500).max(40_000) }).strict(),
  page_act: z
    .object({
      tabId,
      ref,
      action: z.enum(['click', 'type', 'select']),
      expect: z.string().max(400),
      text: z.string().max(MAX_TYPED_CHARS).optional(),
      clear: z.boolean().optional(),
      submit: z.boolean().optional(),
      option: z.string().max(400).optional(),
      allowSecret: z.string().max(400).optional(),
    })
    .strict(),
  page_scroll: z
    .object({
      tabId,
      doc,
      direction: z.enum(['up', 'down', 'left', 'right', 'top', 'bottom']),
      ref: ref.optional(),
    })
    .strict(),
  page_wait: z
    .object({
      tabId,
      doc,
      text: z.string().min(1).max(200).optional(),
      timeoutMs: z.number().int().min(100).max(15_000),
    })
    .strict(),
  page_navigate: z.object({ tabId, doc, url: webUrl }).strict(),
  page_back: z.object({ tabId, doc }).strict(),
  page_semantics: z.object({ tabId, doc }).strict(),
  page_capture: z.object({ tabId, doc, fullPage: z.boolean() }).strict(),
  cdp_input: z
    .object({
      tabId,
      doc,
      input: z.discriminatedUnion('type', [
        z
          .object({
            type: z.literal('click'),
            x: cssX,
            y: cssY,
            button: z.enum(['left', 'right', 'middle']),
            clickCount: z.number().int().min(1).max(3),
          })
          .strict(),
        z.object({ type: z.literal('key'), key: z.enum(KEYS), focus }).strict(),
        z
          .object({ type: z.literal('text'), text: z.string().min(1).max(MAX_TYPED_CHARS), focus })
          .strict(),
        z
          .object({
            type: z.literal('wheel'),
            x: cssX,
            y: cssY,
            deltaX: z.number().finite().min(-20_000).max(20_000),
            deltaY: z.number().finite().min(-20_000).max(20_000),
          })
          .strict(),
      ]),
    })
    .strict(),
  cdp_console: z.object({ tabId, doc }).strict(),
  // Not in the Chrome Web Store's build (`edition.ts`).
  ...((STORE_EDITION
    ? {}
    : {
        cdp_evaluate: z
          .object({ tabId, doc, expression: z.string().min(1).max(MAX_CODE_CHARS) })
          .strict(),
      }) as {
    cdp_evaluate: z.ZodObject<{
      tabId: typeof tabId
      doc: typeof doc
      expression: z.ZodString
    }>
  }),
  cdp_network: z.object({ tabId, doc }).strict(),
  cdp_accessibility: z.object({ tabId, doc }).strict(),
  debugger_state: z.object({}).strict(),
  /** `own`: only what the asking panel used (it is closing); without it, every tab (switch off). */
  debugger_detach: z.object({ own: z.boolean().optional() }).strict(),
  context_script: z.object({ on: z.boolean() }).strict(),
  /** The page's WebMCP tools (the person's switch and the site's grant checked in the worker). */
  webmcp_list: z.object({ tabId, doc }).strict(),
  /**
   * Call one: on the document and the site the card named (checked again right before), the
   * input as JSON text within its cap.
   */
  webmcp_call: z
    .object({
      tabId,
      doc,
      site: z.string().min(1).max(253),
      name: z.string().regex(SITE_TOOL_NAME),
      input: z.string().min(2).max(MAX_SITE_INPUT_CHARS),
    })
    .strict(),
} as const

export type PageOp = keyof typeof PAGE_OP_SCHEMAS
