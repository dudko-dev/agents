import './zod-config.ts'
import { z } from 'zod'
import { PAGE_OP_SCHEMAS } from './page-schemas.ts'

/**
 * The input of every browser operation: ONE schema per operation, used twice - by the tool the
 * model calls (its `inputSchema`) and by the service worker on the message it receives (the
 * panel is trusted, but a message is checked where it is acted on). Strict: an unknown key is an
 * error, not something silently ignored.
 */

const tabId = z.number().int().nonnegative().describe('A tab id from tabs_list / tabs_get_active')
const windowId = z.number().int().nonnegative().describe('A window id from windows_list')
/** An address the model asks to open: http(s) only - the service worker judges it again. */
const webUrl = z
  .string()
  .max(2048)
  .describe('An http(s) address. Browser pages (chrome://), extension pages and stores are refused')

/** A tab title in a result is cut at this length (`handlers.ts` clips with it). */
export const MAX_TITLE_CHARS = 150

/**
 * What the consent card shows besides the id: the title the model read in `tabs_list`. The
 * worker compares it with the tab's real title (clipped alike) and refuses on a difference, so
 * the person allows what they read, not just a number.
 */
const shownTitle = z
  .string()
  .max(1000)
  .describe('The tab title exactly as tabs_list returned it (shown to the person; checked)')

export const OP_SCHEMAS = {
  tabs_list: z
    .object({ windowId: windowId.optional().describe('Only the tabs of this window') })
    .strict(),
  tabs_get_active: z.object({}).strict(),
  tabs_open: z
    .object({
      url: webUrl,
      windowId: windowId.optional().describe('The window to open it in (default: the current)'),
      active: z.boolean().optional().describe('Switch to the new tab (default true)'),
    })
    .strict(),
  tabs_close: z.object({ tabId, title: shownTitle }).strict(),
  tabs_focus: z.object({ tabId }).strict(),
  tabs_move: z
    .object({
      tabId,
      title: shownTitle,
      index: z
        .number()
        .int()
        .min(-1)
        .max(10_000)
        .describe('The position in the window, from 0; -1 = the end'),
      windowId: windowId.optional().describe('Move it to this window (default: where it is)'),
    })
    .strict(),
  windows_list: z.object({}).strict(),
  windows_create: z
    .object({
      url: webUrl.optional().describe('An http(s) address for its first tab'),
      focused: z.boolean().optional().describe('Bring it to the front (default true)'),
    })
    .strict(),
  windows_focus: z.object({ windowId }).strict(),
  windows_close: z
    .object({
      windowId,
      tabCount: z
        .number()
        .int()
        .nonnegative()
        .describe('The number of tabs in it, exactly as windows_list returned it (checked)'),
      activeTitle: z
        .string()
        .max(1000)
        .describe('The title of its active tab, exactly as windows_list returned it (checked)'),
    })
    .strict(),
  ...PAGE_OP_SCHEMAS,
} as const

/** The tab and window operations (stage 1): each one is a tool the model calls as it is. */
export const TAB_OPS = [
  'tabs_list',
  'tabs_get_active',
  'tabs_open',
  'tabs_close',
  'tabs_focus',
  'tabs_move',
  'windows_list',
  'windows_create',
  'windows_focus',
  'windows_close',
] as const
export type TabOp = (typeof TAB_OPS)[number]

export type BrowserOp = keyof typeof OP_SCHEMAS
export type OpInput<O extends BrowserOp> = z.infer<(typeof OP_SCHEMAS)[O]>

export const BROWSER_OPS = Object.keys(OP_SCHEMAS) as BrowserOp[]

export const isBrowserOp = (value: unknown): value is BrowserOp =>
  typeof value === 'string' && Object.hasOwn(OP_SCHEMAS, value)
