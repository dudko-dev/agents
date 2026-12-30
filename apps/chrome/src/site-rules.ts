import type { ToolApprovalMode } from '@dudko.dev/agent-web'

/**
 * Per-site rules for reading and acting on pages: the person sets `allow`, `ask` or `deny` for a
 * site (its host, exactly); a site without a rule is `ask`. Pure: no `chrome.*` - the panel keeps
 * them in `chrome.storage.local` under `SITE_RULES_KEY` and the tools decide with `pageConsent`.
 *
 * A rule is the PERSON's: nothing a page shows or the model says changes one (no tool writes
 * them). Page content is never an input here - only the tab's address, which the worker read
 * from Chrome, and the kind of call.
 */

export const SITE_RULES_KEY = 'dd-agent/site-rules'

export type SiteRule = 'allow' | 'ask' | 'deny'
export type SiteRules = Record<string, SiteRule>

export const SITE_RULE_VALUES: readonly SiteRule[] = ['allow', 'ask', 'deny']
/** The most rules kept (a longer list in storage is cut, never trusted to be small). */
export const MAX_SITE_RULES = 500

export const isSiteRule = (value: unknown): value is SiteRule =>
  typeof value === 'string' && (SITE_RULE_VALUES as readonly string[]).includes(value)

/**
 * A site as a rule names it: the host of an http(s) address (or a bare host), lower-cased,
 * without a trailing dot and without a port. `undefined` for anything else.
 */
export const siteOf = (address: string | undefined): string | undefined => {
  if (!address) return undefined
  const text = address.trim()
  let url: URL
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`)
  } catch {
    return undefined
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
  if (url.username || url.password) return undefined
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  return host && host.length <= 253 ? host : undefined
}

/** Whatever storage held, as rules: unknown hosts and values are dropped, the list capped. */
export const parseSiteRules = (value: unknown): SiteRules => {
  const out: SiteRules = {}
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return out
  let count = 0
  for (const [key, rule] of Object.entries(value as Record<string, unknown>)) {
    if (count >= MAX_SITE_RULES) break
    const site = siteOf(key)
    if (!site || site !== key || !isSiteRule(rule)) continue
    out[site] = rule
    count += 1
  }
  return out
}

/** The rule for a tab's address: its host exactly, else `ask`. */
export const ruleFor = (rules: SiteRules, address: string | undefined): SiteRule => {
  const site = siteOf(address)
  if (!site) return 'deny'
  return Object.hasOwn(rules, site) ? rules[site] : 'ask'
}

/** The sites set to Deny: where the agent's own web requests (`web_fetch`) do not go either. */
export const deniedSites = (rules: SiteRules): string[] =>
  Object.keys(rules)
    .filter((site) => rules[site] === 'deny')
    .sort()

/**
 * What a page tool does: reads a page, acts on it, types into a secret field, or runs code the
 * model wrote in the page (`code`: DevTools, with the person's login on that site).
 */
export type PageCallKind = 'read' | 'act' | 'secret' | 'code'

/**
 * Whether a call on a page runs, is asked, or is refused:
 *  - the site's rule `deny` refuses everything, reading included;
 *  - typing into a password / card / one-time-code field, and running code in the page, are asked
 *    EVERY time (the card names the field / shows the whole code), whatever the site's rule and
 *    the chat's mode - except the read-only mode, which refuses them like every action;
 *  - an action is refused in the chat's read-only mode, runs on a site set to `allow`, and is
 *    asked on any other (`ask`, the default) - the chat's Auto mode does not skip it: only the
 *    person's rule for the site does;
 *  - reading runs on `allow`, is asked on `ask`.
 */
export const pageConsent = (opts: {
  rule: SiteRule
  kind: PageCallKind
  mode: ToolApprovalMode
}): 'allow' | 'ask' | 'deny' => {
  if (opts.rule === 'deny') return 'deny'
  if (opts.kind === 'read') return opts.rule === 'allow' ? 'allow' : 'ask'
  if (opts.mode === 'read-only') return 'deny'
  if (opts.kind === 'secret' || opts.kind === 'code') return 'ask'
  return opts.rule === 'allow' ? 'allow' : 'ask'
}

/** The consent gate's name for a call on a page: the tool and the site, e.g. `page_click@example.com`. */
export const pageGateName = (tool: string, site: string): string => `${tool}@${site}`

/**
 * The gate's rule for those names: `ask` EVERY time - a request an explicit rule asked offers no
 * "Always allow": the person's way to stop being asked is the site's rule, which they set.
 */
export const PAGE_GATE_RULES = { '*@*': 'ask' } as const
