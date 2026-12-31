import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useLabels, type AgentLabels, type AgentLabelsOverride } from '../labels.js'
import type { ApprovalChange, ApprovalView, SkillConsentView } from '@dudko.dev/agent-web-ui'
import { previewValue, readableBody } from '@dudko.dev/agent-web-ui'
import { ArmedButton } from './ArmedButton.js'
import { HostAddress, hostValueText } from './HostSettings.js'
import { AlertIcon, ShieldIcon } from './icons.js'

export interface ToolApprovalPromptProps {
  /** Pending requests (e.g. `agent.pendingApprovals`). */
  approvals: ApprovalView[]
  onApprove: (id: string, options?: { remember?: boolean }) => void
  onDeny: (id: string, reason?: string) => void
  /**
   * Offer "Always allow" (remembers the tool for the agent's life - for an MCP App's request, that
   * app's tool for the page's life, `useAgent`'s `appToolGrants`) - and, on a request about an
   * MCP server's skill, "Always for this server" (that server's skills for the agent's life,
   * nested ones excepted), and on a request about a site (`approval.site`) "Always" (that host,
   * never the tool), and on a change to a site with access set up (`approval.siteWrite`) "Always
   * on <host>" (the changes on that host; never offered for an agent on a server, which keeps
   * none). Default true - except on a request an explicit `'ask'` rule asked
   * (`approval.rule`): the core asks it every time, and no "always allow" answers a rule, so it
   * is not offered there. `false` offers it nowhere; a function decides per request (it may offer
   * it on a rule's request too - the grant is kept, and the rule still asks). Never offered on a
   * change of the app (`approval.change`): that is asked every time - nor on a request beyond what
   * a schedule's run was allowed (`approval.beyondGrant`).
   */
  allowRemember?: boolean | ((approval: ApprovalView) => boolean)
  /**
   * On a request about an MCP server's skill: the collapsible preview of the instructions the
   * model would read (plain text). Default true.
   */
  showSkillPreview?: boolean
  /**
   * On a request about a site (`approval.site`): the line under the buttons that says "Always"
   * adds the site to the list in settings (`siteAlwaysNote`). Default true. Turn it off unless
   * your `egress.onAllowHost` keeps the host: the library stores nothing.
   */
  showSiteNote?: boolean
  /**
   * Say which helper is asking when the call is a helper's, not the run's own (default true).
   */
  showHelper?: boolean
  /** Render a request yourself (gets the built-in card as `fallback`). */
  renderApproval?: (approval: ApprovalView, fallback: ReactNode) => ReactNode
  labels?: AgentLabelsOverride
  className?: string
}

/**
 * The card for a request about an MCP server's skill (`approval.skill`): which server offers
 * which skill, its description, size and files, and - collapsed - the very text the model would
 * read. Every string of the server's is a text node in a box captioned as the server's.
 */
const SkillConsentCard = ({
  approval: a,
  skill,
  helper,
  L,
  allowRemember,
  showPreview,
  onApprove,
  onDeny,
}: {
  approval: ApprovalView
  skill: SkillConsentView
  helper: ApprovalView['subagent']
  L: AgentLabels
  allowRemember: boolean
  showPreview: boolean
  onApprove: ToolApprovalPromptProps['onApprove']
  onDeny: ToolApprovalPromptProps['onDeny']
}) => (
  <div
    className={`awr-approval awr-approval--skill${helper ? ' awr-approval--helper' : ''}`}
    data-skill={skill.name}
    data-skill-server={skill.server}
    data-subagent={helper?.id}
  >
    <div className="awr-approval__head">
      <ShieldIcon size={14} className="awr-approval__icon" />
      <span>{L.skillConsentLead(skill.server, skill.skill)}</span>
    </div>
    {skill.description && <p className="awr-approval__quote">{skill.description}</p>}
    <p className="awr-approval__skillmeta">
      <code className="awr-tool__name">{skill.name}</code>
      <span>{L.skillConsentSize(skill.size, skill.fileCount)}</span>
    </p>
    {skill.byUri && <p className="awr-approval__from">{L.skillConsentByUri}</p>}
    {skill.nestedIn && (
      <p className="awr-approval__from awr-approval__nested">
        {L.skillConsentNested(skill.nestedIn)}
      </p>
    )}
    {skill.dynamic && (
      <p className="awr-approval__from awr-approval__dynamic">{L.skillConsentDynamic}</p>
    )}
    {skill.dynamic && skill.noFileListing && (
      <p className="awr-approval__from">{L.skillConsentNoFileListing}</p>
    )}
    {showPreview && skill.body !== undefined && (
      <details className="awr-approval__preview">
        <summary>{L.skillConsentPreview}</summary>
        <pre className="awr-approval__quote awr-approval__body">{skill.body}</pre>
        {skill.files.length > 0 && (
          <p className="awr-approval__from">
            {L.skillConsentFiles(skill.files.join(', '), skill.fileCount - skill.files.length)}
          </p>
        )}
      </details>
    )}
    <p className="awr-approval__from">{L.skillConsentNote(skill.server, skill.consent)}</p>
    <div className="awr-approval__actions">
      <button type="button" className="awr-btn awr-btn--primary" onClick={() => onApprove(a.id)}>
        {L.skillConsentAllow}
      </button>
      {allowRemember && (
        <button
          type="button"
          className="awr-btn"
          onClick={() => onApprove(a.id, { remember: true })}
        >
          {L.skillConsentAlways}
        </button>
      )}
      <button
        type="button"
        className="awr-btn awr-btn--danger"
        onClick={() => onDeny(a.id, L.skillConsentDeclined)}
      >
        {L.skillConsentDeny}
      </button>
    </div>
  </div>
)

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

/**
 * A box of plain text, whole: one longer than its box scrolls in it (`is-scrollable`), and the box
 * then takes the keyboard's focus, named.
 */
const useScrollBox = <E extends HTMLElement>(text: string, className: string, label: string) => {
  const ref = useRef<E>(null)
  const [more, setMore] = useState(false)
  useIsoLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setMore(el.scrollHeight > el.clientHeight + 1)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [text])
  return {
    ref,
    className: `${className}${more ? ' is-scrollable' : ''}`,
    ...(more ? { tabIndex: 0, role: 'group', 'aria-label': label } : {}),
  }
}

/** The address of a site question, whole: plain text, never a link. */
const SiteAddress = ({ url, label }: { url: string; label: string }) => (
  <p {...useScrollBox<HTMLParagraphElement>(url, 'awr-site__url', label)}>
    <bdi dir="ltr">{url}</bdi>
  </p>
)

/** What a write sends, whole: plain text (`readableBody`). */
const SiteBody = ({ text, label }: { text: string; label: string }) => (
  <pre {...useScrollBox<HTMLPreElement>(text, 'awr-site__body', label)}>
    <bdi dir="ltr">{text}</bdi>
  </pre>
)

/**
 * The card for a site the assistant asks to read (`approval.site`, the core's `egress.ask`): the
 * host and the address are the core's, from the validated URL - nothing on it is the call's
 * `input`. "Once" is a yes, "Always" a yes with `remember` (this host, never the tool), "No" a no.
 */
const SiteConsentCard = ({
  approval: a,
  site,
  helper,
  L,
  allowRemember,
  showNote,
  onApprove,
  onDeny,
}: {
  approval: ApprovalView
  site: NonNullable<ApprovalView['site']>
  helper: ApprovalView['subagent']
  L: AgentLabels
  allowRemember: boolean
  showNote: boolean
  onApprove: ToolApprovalPromptProps['onApprove']
  onDeny: ToolApprovalPromptProps['onDeny']
}) => (
  <div
    className={`awr-approval awr-approval--site${helper ? ' awr-approval--helper' : ''}`}
    data-site={site.host}
    data-subagent={helper?.id}
  >
    <div className="awr-approval__head">
      <ShieldIcon size={14} className="awr-approval__icon" />
      <span>{L.siteLead}</span>
      {helper && <span className="awr-tool__tag">{L.subagentHelper}</span>}
    </div>
    <p className="awr-site__host">
      <bdi dir="ltr">{site.host}</bdi>
    </p>
    <SiteAddress url={site.url} label={L.changeAddress} />
    <div className="awr-approval__actions">
      <button type="button" className="awr-btn awr-btn--primary" onClick={() => onApprove(a.id)}>
        {L.siteOnce}
      </button>
      {allowRemember && (
        <button
          type="button"
          className="awr-btn"
          onClick={() => onApprove(a.id, { remember: true })}
        >
          {L.siteAlways}
        </button>
      )}
      <button
        type="button"
        className="awr-btn awr-btn--danger"
        onClick={() => onDeny(a.id, L.declinedReason)}
      >
        {L.siteNo}
      </button>
    </div>
    {allowRemember && showNote && L.siteAlwaysNote && (
      <p className="awr-approval__from">{L.siteAlwaysNote}</p>
    )}
  </div>
)

const SITE_WRITE_LEADS = {
  POST: 'siteWritePost',
  PUT: 'siteWritePut',
  PATCH: 'siteWritePatch',
  DELETE: 'siteWriteDelete',
} as const

/**
 * The card for a change to a site with access set up (`approval.siteWrite`, the core's
 * `egress.siteHeaders`): what is done, the host, the address, what is sent and the NAMES of the
 * headers added are the core's - nothing on it is the call's `input`. "Allow once" is a yes,
 * "Always on <host>" a yes with `remember` (the changes on this host), "No" a no.
 */
const SiteWriteCard = ({
  approval: a,
  write,
  helper,
  L,
  allowRemember,
  onApprove,
  onDeny,
}: {
  approval: ApprovalView
  write: NonNullable<ApprovalView['siteWrite']>
  helper: ApprovalView['subagent']
  L: AgentLabels
  allowRemember: boolean
  onApprove: ToolApprovalPromptProps['onApprove']
  onDeny: ToolApprovalPromptProps['onDeny']
}) => {
  const removes = write.method === 'DELETE'
  const Icon = removes ? AlertIcon : ShieldIcon
  const lead = Object.hasOwn(SITE_WRITE_LEADS, write.method)
    ? SITE_WRITE_LEADS[write.method as keyof typeof SITE_WRITE_LEADS]
    : 'siteWritePatch'
  return (
    <div
      className={`awr-approval awr-approval--site awr-approval--write${removes ? ' awr-approval--delete' : ''}${helper ? ' awr-approval--helper' : ''}`}
      data-site={write.host}
      data-method={write.method}
      data-subagent={helper?.id}
    >
      <div className="awr-approval__head">
        <Icon size={14} className="awr-approval__icon" />
        <span>
          {L[lead]} <code className="awr-tool__name awr-site__method">{write.method}</code>
        </span>
        {helper && <span className="awr-tool__tag">{L.subagentHelper}</span>}
      </div>
      <p className="awr-site__host">
        <bdi dir="ltr">{write.host}</bdi>
      </p>
      <SiteAddress url={write.url} label={L.changeAddress} />
      {write.body && (
        <SiteBody text={readableBody(write.body, write.contentType)} label={L.siteWriteBody} />
      )}
      {write.headers.length > 0 && (
        <p className="awr-approval__from">{L.siteWriteKeys(write.headers.join(', '))}</p>
      )}
      <div className="awr-approval__actions">
        <button type="button" className="awr-btn awr-btn--primary" onClick={() => onApprove(a.id)}>
          {L.approve}
        </button>
        {allowRemember && (
          <button
            type="button"
            className="awr-btn"
            onClick={() => onApprove(a.id, { remember: true })}
          >
            {L.siteWriteAlways(write.host)}
          </button>
        )}
        <button
          type="button"
          className="awr-btn awr-btn--danger"
          onClick={() => onDeny(a.id, L.declinedReason)}
        >
          {L.siteNo}
        </button>
      </div>
    </div>
  )
}

/**
 * The card for a change of the app itself (`approval.change`, `createHostSettings`): the host's
 * own name of the setting, what it is and what it would be - or an action's address in full.
 * Nothing on it is the model's words, and there is no "always allow": each change is asked.
 */
const ChangeConsentCard = ({
  approval: a,
  change,
  L,
  onApprove,
  onDeny,
}: {
  approval: ApprovalView
  change: ApprovalChange
  L: AgentLabels
  onApprove: ToolApprovalPromptProps['onApprove']
  onDeny: ToolApprovalPromptProps['onDeny']
}) => (
  <div
    className="awr-approval awr-approval--change"
    data-change={change.id}
    data-change-kind={change.kind}
  >
    <div className="awr-approval__head">
      <ShieldIcon size={14} className="awr-approval__icon" />
      <span>{change.kind === 'setting' ? L.approvalLeadSetting : L.approvalLeadAction}</span>
    </div>
    <p className="awr-change__label">{change.label}</p>
    {(change.to || change.url || change.lines) && (
      <dl className="awr-change">
        {change.from && (
          <>
            <dt>{L.changeNow}</dt>
            <dd data-change-from>{hostValueText(change.from, L)}</dd>
          </>
        )}
        {change.to && (
          <>
            <dt>{L.changeNext}</dt>
            <dd data-change-to>
              <strong>{hostValueText(change.to, L)}</strong>
            </dd>
          </>
        )}
        {change.url && (
          <>
            <dt>{L.changeAddress}</dt>
            <dd data-change-url>
              <HostAddress url={change.url} />
            </dd>
          </>
        )}
        {change.lines?.map((line, i) => (
          <Fragment key={i}>
            <dt>{line.label}</dt>
            <dd>{line.value}</dd>
          </Fragment>
        ))}
      </dl>
    )}
    {change.note && <p className="awr-change__note">{change.note}</p>}
    <div className="awr-approval__actions">
      <button type="button" className="awr-btn awr-btn--primary" onClick={() => onApprove(a.id)}>
        {L.approve}
      </button>
      <button
        type="button"
        className="awr-btn awr-btn--danger"
        onClick={() => onDeny(a.id, L.declinedReason)}
      >
        {L.deny}
      </button>
    </div>
  </div>
)

/**
 * A summary's text, each run of non-space characters kept together: a line wraps at its spaces
 * (a command's `--short` is never cut after its hyphens), and a word wider than the card breaks
 * anywhere only as the last resort. The text is the summary's, character for character.
 */
const SummaryText = ({ text }: { text: string }) => (
  <>
    {text.split(/(\s+)/).map((part, i) =>
      i % 2 === 1 || part === '' ? (
        part
      ) : (
        <span key={i} className="awr-approval__word">
          {part}
        </span>
      ),
    )}
  </>
)

/**
 * Consent cards for tool calls the agent wants to make — "Allow once",
 * "Always allow" and "Deny" - for an MCP server's skill about to enter the agent's context
 * ("Allow once", "Always for this server", "Deny"), for a site the assistant asks to read
 * ("Once", "Always", "No"), and for a change to a site with access set up ("Allow once", "Always
 * on <host>", "No"). Wire it to {@link useAgent}'s
 * `pendingApprovals`, `approve` and `deny`; `<AgentChat>` renders it for you.
 */
export const ToolApprovalPrompt = ({
  approvals,
  onApprove,
  onDeny,
  allowRemember = true,
  showSkillPreview = true,
  showSiteNote = true,
  showHelper = true,
  renderApproval,
  labels,
  className,
}: ToolApprovalPromptProps) => {
  const L = useLabels(labels)
  if (approvals.length === 0) return null
  // (Beyond what a schedule's run was allowed: once only, whatever the host says.)
  const mayRemember = (a: ApprovalView): boolean =>
    !a.beyondGrant &&
    (typeof allowRemember === 'function' ? allowRemember(a) : allowRemember && !a.rule)
  return (
    <div className={['awr-approvals', className].filter(Boolean).join(' ')} role="alert">
      {approvals.map((a) => {
        if (a.siteWrite) {
          const card = (
            <SiteWriteCard
              key={a.id}
              approval={a}
              write={a.siteWrite}
              helper={showHelper ? a.subagent : undefined}
              L={L}
              allowRemember={!a.siteWrite.once && mayRemember(a)}
              onApprove={onApprove}
              onDeny={onDeny}
            />
          )
          return renderApproval ? <div key={a.id}>{renderApproval(a, card)}</div> : card
        }
        if (a.site) {
          const card = (
            <SiteConsentCard
              key={a.id}
              approval={a}
              site={a.site}
              helper={showHelper ? a.subagent : undefined}
              L={L}
              allowRemember={mayRemember(a)}
              showNote={showSiteNote}
              onApprove={onApprove}
              onDeny={onDeny}
            />
          )
          return renderApproval ? <div key={a.id}>{renderApproval(a, card)}</div> : card
        }
        if (a.skill) {
          const card = (
            <SkillConsentCard
              key={a.id}
              approval={a}
              skill={a.skill}
              helper={showHelper ? a.subagent : undefined}
              L={L}
              allowRemember={mayRemember(a)}
              showPreview={showSkillPreview}
              onApprove={onApprove}
              onDeny={onDeny}
            />
          )
          return renderApproval ? <div key={a.id}>{renderApproval(a, card)}</div> : card
        }
        if (a.change) {
          const card = (
            <ChangeConsentCard
              key={a.id}
              approval={a}
              change={a.change}
              L={L}
              onApprove={onApprove}
              onDeny={onDeny}
            />
          )
          return renderApproval ? <div key={a.id}>{renderApproval(a, card)}</div> : card
        }
        // A helper's role is text the model wrote: shown as plain text, shortened.
        const helper = showHelper ? a.subagent : undefined
        // An MCP App asks, not the agent: said in the lead, with the server's own tool name.
        const app = a.app
        const card = (
          <div
            key={a.id}
            className={`awr-approval${helper ? ' awr-approval--helper' : ''}${app ? ' awr-approval--app' : ''}`}
            data-subagent={helper?.id}
            data-app-server={app?.server}
            data-app={app?.frame}
            // An app's card is where its "waiting for you" badge takes the focus - never a button.
            tabIndex={app ? -1 : undefined}
          >
            <div className="awr-approval__head">
              <ShieldIcon size={14} className="awr-approval__icon" />
              <span>
                {app
                  ? L.approvalLeadApp(app.server)
                  : helper
                    ? L.approvalLeadHelper(
                        previewValue(helper.role ?? '', 60) || undefined,
                        helper.depth,
                      )
                    : L.approvalLead}{' '}
                <code className="awr-tool__name">{app ? app.tool : a.name}</code>
                {a.readOnly && !app ? ` (${L.readOnlyTool})` : ''}
              </span>
            </div>
            {a.summary ? (
              // The tool's own words about the call (a write's path and line counts, a commit's
              // message): plain text, in place of the raw input.
              <pre className="awr-approval__input awr-approval__summary">
                <SummaryText text={a.summary} />
              </pre>
            ) : (
              previewValue(a.input, 300) && (
                <pre className="awr-approval__input">{previewValue(a.input, 300)}</pre>
              )
            )}
            {app && (
              <p className="awr-approval__from">{L.approvalFromApp(app.server, a.readOnly)}</p>
            )}
            <div className="awr-approval__actions">
              {app ? (
                // An app chooses when its request appears - while the person types, or under a
                // click aimed at the app: its "yes" takes a press only once it has been shown and
                // still for a moment (`ArmedButton`, `createPromptArming`).
                <>
                  <ArmedButton
                    className="awr-btn awr-btn--primary"
                    onActivate={() => onApprove(a.id)}
                  >
                    {L.approve}
                  </ArmedButton>
                  {mayRemember(a) && (
                    <ArmedButton
                      className="awr-btn"
                      onActivate={() => onApprove(a.id, { remember: true })}
                    >
                      {L.alwaysAllow}
                    </ArmedButton>
                  )}
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="awr-btn awr-btn--primary"
                    onClick={() => onApprove(a.id)}
                  >
                    {L.approve}
                  </button>
                  {mayRemember(a) && (
                    <button
                      type="button"
                      className="awr-btn"
                      onClick={() => onApprove(a.id, { remember: true })}
                    >
                      {L.alwaysAllow}
                    </button>
                  )}
                </>
              )}
              <button
                type="button"
                className="awr-btn awr-btn--danger"
                onClick={() => onDeny(a.id, L.declinedReason)}
              >
                {L.deny}
              </button>
            </div>
          </div>
        )
        return renderApproval ? <div key={a.id}>{renderApproval(a, card)}</div> : card
      })}
    </div>
  )
}
