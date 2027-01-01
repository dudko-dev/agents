import { useSyncExternalStore } from 'react'
import { Switch } from '../../../app/src/ui/settings/Switch.tsx'
import { isSiteRule, SITE_RULE_VALUES } from '../site-rules.ts'
import type { ContextSwitches } from '../page-context.ts'
import {
  forget,
  getSnapshot,
  openMicPage,
  setDevtools,
  setRule,
  setSwitch,
  setWebmcp,
  subscribe,
} from './browser.ts'

/** A rule's name on the select. */
export const RULE_LABEL = { allow: 'Allow', ask: 'Ask', deny: 'Deny' } as const

const SHARE: { key: keyof ContextSwitches; label: string }[] = [
  { key: 'tab', label: 'The active tab’s address and title' },
  { key: 'selection', label: 'The text selected in it' },
  { key: 'focus', label: 'The focused element (its role and label, never what is typed in it)' },
]

/**
 * Settings → Browser: what the agent may do in this browser - page access per site, DevTools, the
 * microphone, and what goes with each message. In the app's own look (its classes and tokens).
 * Every control here is the person's: no tool changes any of it.
 */
export const BrowserTab = () => {
  const s = useSyncExternalStore(subscribe, getSnapshot)
  return (
    <>
      <section className="settings__section" aria-labelledby="browser-access">
        <h2 id="browser-access" className="section-title">
          Page access
        </h2>
        <p className="muted small">
          The agent reads and acts only on the sites you allow. Each site has a rule: Allow (no
          questions), Ask (a card before every read and action - the default) or Deny. Allow a site
          from the bar above the message box while its page is open.
        </p>
        {s.loaded && s.sites.length === 0 && (
          <p className="note" data-testid="browser-no-sites">
            No site yet: open a page and press “Allow on …” above the message box.
          </p>
        )}
        {s.sites.length > 0 && (
          <ul className="prows" role="list" data-testid="browser-sites">
            {s.sites.map((row) => (
              <li key={row.site} className="prow">
                <div className="prow__head">
                  <span className="prow__name wrap">{row.site}</span>
                  {!row.granted && <span className="prow__state muted small">no access</span>}
                </div>
                <div className="prow__actions">
                  <select
                    className="select select--compact"
                    aria-label={`Rule for ${row.site}`}
                    value={row.rule}
                    onChange={(e) => {
                      if (isSiteRule(e.target.value)) void setRule(row.site, e.target.value)
                    }}
                  >
                    {SITE_RULE_VALUES.map((r) => (
                      <option key={r} value={r}>
                        {RULE_LABEL[r]}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn btn--small"
                    aria-label={`Remove ${row.site}`}
                    onClick={() => void forget(row.site)}
                  >
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="settings__section" aria-labelledby="browser-devtools">
        <h2 id="browser-devtools" className="section-title">
          DevTools access
        </h2>
        <div className="across__row">
          <span className="across__name">Use DevTools</span>
          <Switch
            checked={s.devtools}
            label="DevTools access"
            onChange={(on) => void setDevtools(on)}
          />
        </div>
        <p className="muted small">
          Off by default. Pictures of background tabs and whole pages, the console, the network, the
          accessibility tree, and real mouse and keyboard input for canvas apps. While the agent
          uses it Chrome shows a bar saying “Agent by dudko.dev started debugging this browser”;
          Cancel there detaches at once.
        </p>
      </section>

      <section className="settings__section" aria-labelledby="browser-webmcp">
        <h2 id="browser-webmcp" className="section-title">
          Sites’ own tools
        </h2>
        <div className="across__row">
          <span className="across__name">Use sites’ own tools (WebMCP)</span>
          <Switch
            checked={s.webmcp}
            label="Use sites’ own tools (WebMCP)"
            onChange={(on) => void setWebmcp(on)}
          />
        </div>
        <p className="muted small">
          Off by default. Some sites offer tools for agents themselves (WebMCP). With this on, the
          agent can list them on a site you allowed, and call one - you are asked every time, with
          the site, the tool and its input on the card, since it runs that site’s code as you. The
          input goes to the site; the list of its tools and what a tool returns go to the chat’s
          model, like a page’s text.
        </p>
      </section>

      <section className="settings__section" aria-labelledby="browser-mic">
        <h2 id="browser-mic" className="section-title">
          Microphone
        </h2>
        <p className="muted small">
          For dictation and the voice modes (turn by turn, voice conversation) (
          <span data-testid="browser-mic-state">
            {s.mic === 'granted' ? 'allowed' : s.mic === 'denied' ? 'blocked' : 'not allowed yet'}
          </span>
          ). Chrome cannot ask from the side panel: the button opens a tab of the extension where it
          asks once. Nothing is recorded there.
        </p>
        {s.mic !== 'granted' && (
          <div className="prow__actions">
            <button type="button" className="btn" onClick={openMicPage}>
              Allow the microphone…
            </button>
          </div>
        )}
      </section>

      <section className="settings__section" aria-labelledby="browser-share">
        <h2 id="browser-share" className="section-title">
          Share with each message
        </h2>
        <p className="muted small">
          Off by default. What is on is shown in the “Sharing” chip above the message box, and goes
          with each message as quoted data - never from a browser page, an extension page or a site
          whose rule is Deny.
        </p>
        <div className="fields">
          {SHARE.map(({ key, label }) => (
            <div key={key} className="across__row">
              <span className="across__name">{label}</span>
              <Switch
                checked={s.switches[key]}
                label={label}
                onChange={(on) => void setSwitch(key, on)}
              />
            </div>
          ))}
        </div>
      </section>
    </>
  )
}
