/**
 * `egress.ask`: a site that is not on the allow list is put to the person instead of refused. This
 * module holds what is not about URLs (`egress.ts` judges those) nor about the handler
 * (`approval.ts` asks): the mark of a tool that asks for sites, and one run's answers - one question
 * per site at a time, a "No" kept for the run, no more questions after a few of them.
 */

/** The site a question is about (`ToolApprovalRequest.site`), from the validated URL. */
export interface EgressSite {
  /** The host as it is connected to (a name in other scripts as punycode). */
  host: string
  /** The full address that would be requested (no fragment). */
  url: string
}

/** What a tool that asks for sites carries (internal: `web_fetch` under `egress.ask`). */
export interface SiteConsent {
  /**
   * The question a call needs, or `undefined`: the policy alone decides it (allowed, or refused
   * without asking).
   */
  question: (input: unknown) => EgressSite | undefined
  /** "Always": this host, exactly, for the agent's life; the app is told, with the run that asked. */
  allow: (host: string, from?: SiteRunSource) => void
}

/** The run a site was asked for in. */
export interface SiteRunSource {
  /** Its session (chat). */
  sessionId?: string
  runId?: string
}

/**
 * Mark a tool as one that asks for sites. Not enumerable: a copy of the tool made by spreading it
 * does not ask, and refuses an unlisted site as before. Returns it.
 */
export const withSiteConsent = <T extends object>(tool: T, consent: SiteConsent): T =>
  Object.defineProperty(tool, 'siteConsent', { value: consent, configurable: true })

export const siteConsentOf = (tool: unknown): SiteConsent | undefined => {
  const c = (tool as { siteConsent?: SiteConsent } | undefined)?.siteConsent
  return typeof c?.question === 'function' ? c : undefined
}

/** What was answered for one call, handed to its `execute` as `options.egressSite`. */
/** `declined`: a person said no, now or earlier in the run. */
export type SiteVerdict = { granted: EgressSite } | { refused: string; declined?: true }

/** How an open question ended. */
type SiteAnswer =
  | { by: 'always' | 'once' | 'no' }
  /** Nobody answered (the time limit, a handler that failed). */
  | { by: 'nobody'; refused: string }
  /** The asking call was stopped: a call still waiting asks for itself. */
  | { by: 'stopped' }

/** One run's answers about sites, shared with the runs it starts. */
export interface SiteRun {
  /** Hosts a person said no to: not asked again in this run. */
  refused: Set<string>
  /** How many times a person said no. */
  declined: number
  /** The questions open now, by host. */
  pending: Map<string, { url: string; done: Promise<SiteAnswer> }>
}

export const createSiteRun = (): SiteRun => ({
  refused: new Set(),
  declined: 0,
  pending: new Map(),
})

/** After this many "No"s a run asks about no more sites. */
export const MAX_SITE_REFUSALS = 3

const CARRY_ON = 'Continue without it, or report what is blocked.'

/** The person's decision, or the lack of one. */
export interface SiteDecision {
  approved: boolean
  remember?: boolean
  reason?: string
  by: 'person' | 'no-handler' | 'no-answer'
}

const unlessAborted = <T>(p: Promise<T>, signal: AbortSignal | undefined): Promise<T> => {
  if (!signal) return p
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    const onAbort = (): void => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
    void p.then((v) => {
      signal.removeEventListener('abort', onAbort)
      resolve(v)
    })
  })
}

/**
 * Settle the site of one call. `verdict` is `undefined` when the call needs no question; `asked`
 * says that this call's own question was shown, so its answer is the answer to the call too.
 */
export const settleSite = async (opts: {
  run: SiteRun
  consent: SiteConsent
  input: unknown
  signal?: AbortSignal
  /** Stops the call's time limits while it waits for another call's question. */
  wait?: () => () => void
  /** Put the question to the person. Throws only when the run was stopped. */
  ask: (site: EgressSite) => Promise<SiteDecision>
}): Promise<{ verdict?: SiteVerdict; asked: boolean }> => {
  const { run, consent, input, signal, wait, ask } = opts
  for (;;) {
    signal?.throwIfAborted()
    const site = consent.question(input)
    if (!site) return { asked: false }
    const { host } = site
    const refuse = (refused: string, asked: boolean, declined?: true) => ({
      verdict: { refused, ...(declined ? { declined } : {}) },
      asked,
    })
    if (run.refused.has(host)) {
      return refuse(
        `egress denied: the person already declined ${host} in this run. Do not retry it. ${CARRY_ON}`,
        false,
        true,
      )
    }
    // One question per site at a time: the calls of the same address share its answer, a call of
    // another address of the site asks about its own once "Once" was answered.
    const open = run.pending.get(host)
    if (open) {
      const resume = wait?.()
      let answer: SiteAnswer
      try {
        answer = await unlessAborted(open.done, signal)
      } finally {
        resume?.()
      }
      if (answer.by === 'once' && open.url === site.url) {
        return { verdict: { granted: site }, asked: false }
      }
      if (answer.by === 'nobody') return refuse(answer.refused, false)
      continue
    }
    if (run.declined >= MAX_SITE_REFUSALS) {
      return refuse(
        `egress denied: ${host} is not on the allow list, and the person declined ${run.declined} sites in this run: no more are asked about. ${CARRY_ON}`,
        false,
      )
    }
    let settle!: (answer: SiteAnswer) => void
    run.pending.set(host, { url: site.url, done: new Promise((resolve) => (settle = resolve)) })
    let answer: SiteAnswer = { by: 'stopped' }
    try {
      const decision = await ask(site)
      if (decision.approved) {
        if (decision.remember) consent.allow(host)
        answer = { by: decision.remember ? 'always' : 'once' }
        return { verdict: { granted: site }, asked: true }
      }
      const why = decision.reason ? `: ${decision.reason}` : ''
      if (decision.by === 'person') {
        run.refused.add(host)
        run.declined += 1
        answer = { by: 'no' }
        return refuse(
          `egress denied: the person declined ${host}${why}. Do not retry this address in this run. ${CARRY_ON}`,
          true,
          true,
        )
      }
      const refused =
        decision.by === 'no-handler'
          ? `egress denied: ${host} is not on the allow list, and there is nobody to ask. ${CARRY_ON}`
          : `egress denied: ${host} is not on the allow list, and the question about it got no answer${why}. ${CARRY_ON}`
      answer = { by: 'nobody', refused }
      return refuse(refused, true)
    } finally {
      run.pending.delete(host)
      settle(answer)
    }
  }
}
