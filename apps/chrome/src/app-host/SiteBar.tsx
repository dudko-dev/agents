import { Fragment, useSyncExternalStore } from 'react'
import { isSiteRule, ruleFor, SITE_RULE_VALUES } from '../site-rules.ts'
import { RULE_LABEL } from './BrowserTab.tsx'
import { activeRule, askingIn, getSnapshot, grant, setRule, subscribe } from './browser.ts'

/**
 * A site's name in the bar, whole: one longer than the room takes more lines, broken after a dot
 * where it can be, so both its start and its end are there to read.
 */
const Host = ({ name }: { name: string }) => (
  <span className="browser-bar__host" title={name}>
    {name.split('.').map((label, i) => (
      <Fragment key={i}>
        {i > 0 && (
          <>
            .<wbr />
          </>
        )}
        {label}
      </Fragment>
    ))}
  </span>
)

/**
 * Above the composer:
 *
 * - while a page tool's card of the chat shown waits because a site's rule is Ask (every read and
 *   action on that site is asked, in every chat mode - Auto too), why, and "Always allow on
 *   <site>": the site's rule set to Allow by the person's own click (the card in the chat still
 *   waits for its answer);
 * - else the active tab's site - "Allow on <site>" while the agent cannot read it (Chrome asks;
 *   the click is the gesture it needs), or its rule. Nothing for a browser page, an extension page
 *   or the stores (`guard.ts`).
 */
export const SiteBar = ({ chat }: { chat: string }) => {
  const s = useSyncExternalStore(subscribe, getSnapshot)
  const asking = askingIn(s, chat)
  if (asking && ruleFor(s.rules, `https://${asking}/`) === 'ask')
    return (
      <div
        className="browser-bar"
        role="group"
        aria-label="Why the agent asks"
        data-testid="site-asking"
      >
        <span className="browser-bar__site">
          The agent asks before each read and action on <Host name={asking} />: its rule is Ask.
        </span>
        <button
          type="button"
          className="btn btn--small"
          onClick={() => void setRule(asking, 'allow')}
        >
          Always allow on <Host name={asking} />
        </button>
      </div>
    )
  const site = s.site
  if (!site) return null
  return (
    <div className="browser-bar" role="group" aria-label="This tab’s site" data-testid="site-bar">
      <span className="browser-bar__site">
        {s.siteGranted ? 'Agent on ' : 'The agent cannot read '}
        <Host name={site} />
      </span>
      {s.siteGranted ? (
        <select
          className="select select--compact"
          aria-label="Rule for this site"
          value={activeRule(s)}
          onChange={(e) => {
            if (isSiteRule(e.target.value)) void setRule(site, e.target.value)
          }}
        >
          {SITE_RULE_VALUES.map((r) => (
            <option key={r} value={r}>
              {RULE_LABEL[r]}
            </option>
          ))}
        </select>
      ) : (
        <button type="button" className="btn btn--small" onClick={() => void grant(site)}>
          Allow on <Host name={site} />
        </button>
      )}
    </div>
  )
}
