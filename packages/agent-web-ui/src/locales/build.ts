import type { AgentLabelsOverride } from '../labels.js'
import type { AgentLabelEntry as Entry, AgentLabelCatalog, AgentLabelKey } from './types.js'

type Params = Record<string, string | number>
type Translate = (key: AgentLabelKey, params?: Params) => string

const PLACEHOLDER = /\{(\w+)\}/g

/** The plural form of `entry` for `count` (`other` when the language's category is missing). */
const pluralForm = (entry: Entry, count: number, rules: Intl.PluralRules): string => {
  if (typeof entry === 'string') return entry
  const category = rules.select(count) as keyof typeof entry
  return entry[category] ?? entry.other
}

/**
 * A translator over a catalog: a plural entry is chosen by `params.count` through
 * `Intl.PluralRules(tag)`, and a number filled into a placeholder is formatted with
 * `Intl.NumberFormat(tag)` ("1 234" in Russian, "1.234" in German).
 */
const translatorOf = (tag: string, catalog: AgentLabelCatalog): Translate => {
  const rules = new Intl.PluralRules(tag)
  return (key, params) => {
    const entry = catalog[key]
    if (entry === undefined) throw new Error(`The ${tag} catalog has no "${key}"`)
    const text = pluralForm(entry, Number(params?.count ?? 0), rules)
    if (!params) return text
    return text.replace(PLACEHOLDER, (whole, name: string) => {
      const value = params[name]
      if (value === undefined) return whole
      return typeof value === 'number' ? new Intl.NumberFormat(tag).format(value) : value
    })
  }
}

/** A token count the way a person reads it: 12 345 → "12K" (or the language's own short form). */
const formatTokens = (tag: string, tokens: number): string =>
  new Intl.NumberFormat(tag, { notation: 'compact', maximumFractionDigits: 1 }).format(tokens)

/** A file's size the way a person reads it: bytes, kB or MB in the language's own form. */
const formatBytes = (tag: string, bytes: number): string => {
  const [value, unit] =
    bytes < 1024
      ? [bytes, 'byte']
      : bytes < 1024 * 1024
        ? [bytes / 1024, 'kilobyte']
        : [bytes / 1024 / 1024, 'megabyte']
  return new Intl.NumberFormat(tag, {
    style: 'unit',
    unit,
    // Bytes in full: the short form is "25 byte" in English (and "byte" in Japanese) - the long
    // one is "25 bytes", "25 байт", "25 バイト". kB and MB stay short.
    unitDisplay: unit === 'byte' ? 'long' : 'short',
    maximumFractionDigits: unit === 'megabyte' ? 1 : 0,
  }).format(value)
}

/** A model's size: MB up to a gigabyte, then GB with one decimal (1,024 per step). */
const formatModelSize = (tag: string, bytes: number): string =>
  bytes < 1024 ** 3
    ? new Intl.NumberFormat(tag, {
        style: 'unit',
        unit: bytes < 1024 * 1024 ? 'kilobyte' : 'megabyte',
        unitDisplay: 'short',
        maximumFractionDigits: 0,
      }).format(bytes < 1024 * 1024 ? bytes / 1024 : bytes / 1024 / 1024)
    : new Intl.NumberFormat(tag, {
        style: 'unit',
        unit: 'gigabyte',
        unitDisplay: 'short',
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      }).format(bytes / 1024 ** 3)

/**
 * The chat's labels (`AgentLabelsOverride`) of one language, from its catalog: the strings, and
 * the counted and filled-in phrases as functions over `Intl.PluralRules` / `Intl.NumberFormat` of
 * `tag`. What is not here (`emptyState`, and the parts a catalog has no keys for yet) stays
 * `defaultLabels`' English once merged. `seeAttachments` is not here on purpose: it is the goal
 * the MODEL gets for a message of attachments only, not a text the person reads.
 */
export const labelsFromCatalog = (tag: string, catalog: AgentLabelCatalog): AgentLabelsOverride => {
  const t = translatorOf(tag, catalog)
  const has = (key: AgentLabelKey) => key in catalog
  return {
    status: {
      idle: t('status.idle'),
      initializing: t('status.initializing'),
      ready: t('status.ready'),
      running: t('status.running'),
      error: t('status.error'),
    },
    history: t('history'),
    newChat: t('newChat'),
    totalUsage: t('totalUsage'),
    showHistory: t('showHistory'),
    close: t('close'),
    steps: (count) => t('steps', { count }),
    toolCalls: (count) => t('toolCalls', { count }),
    answerThoughts: t('answerThoughts'),
    answerStopped: t('answerStopped'),
    answerInterrupted: t('answerInterrupted'),
    stepThoughts: t('stepThoughts'),
    usageTitle: t('usageTitle'),
    tokensIn: 'tokensIn' in catalog ? t('tokensIn') : 'in',
    tokensOut: 'tokensOut' in catalog ? t('tokensOut') : 'out',
    tokensThink: 'tokensThink' in catalog ? t('tokensThink') : 'think',
    tokensCached: 'tokensCached' in catalog ? t('tokensCached') : 'cached',
    planned: t('planned'),
    replanned: (_mode, reason) => t('replanned', { reason }),
    placeholder: t('placeholder'),
    // The catalogs' placeholder names no attachment: the same words for a text-only box.
    placeholderTextOnly: t('placeholder'),
    placeholderBusy: t('placeholderBusy'),
    message: t('message'),
    commands: t('commands'),
    commandsTitle: t('commandsTitle'),
    send: t('send'),
    steer: t('steer'),
    stop: t('stop'),
    dismiss: t('dismiss'),
    // Voice (Settings: Voice): the mic, voice messages, the transcript, read aloud.
    dictate: t('dictate'),
    dictateTitle: t('dictateTitle'),
    stopDictation: t('stopDictation'),
    micListening: t('micListening'),
    listening: t('listening'),
    transcribing: t('transcribing'),
    micDenied: t('micDenied'),
    micMissing: t('micMissing'),
    micBusy: t('micBusy'),
    micUnsupported: t('micUnsupported'),
    dictationFailed: t('dictationFailed'),
    recordVoiceMessage: t('recordVoiceMessage'),
    voiceMessage: t('voiceMessage'),
    recording: (elapsed) => t('recording', { elapsed }),
    recordingDone: t('recordingDone'),
    recordingCancel: t('recordingCancel'),
    recordingLimit: t('recordingLimit'),
    audioAttachment: (name) => t('audioAttachment', { name }),
    transcriptOf: (name) => t('transcriptOf', { name }),
    transcriptNote: t('transcriptNote'),
    readAloud: t('readAloud'),
    readAloudPause: t('readAloudPause'),
    readAloudResume: t('readAloudResume'),
    readAloudStop: t('readAloudStop'),
    readAloudLoading: t('readAloudLoading'),
    readAloudCode: t('readAloudCode'),
    readAloudFailed: t('readAloudFailed'),
    model: t('model'),
    toolConsent: t('toolConsent'),
    modes: {
      autopilot: { label: t('mode.autopilot'), hint: t('mode.autopilotHint') },
      'ask-writes': { label: t('mode.askWrites'), hint: t('mode.askWritesHint') },
      'ask-all': { label: t('mode.askAll'), hint: t('mode.askAllHint') },
      'read-only': { label: t('mode.readOnly'), hint: t('mode.readOnlyHint') },
    },
    timerRunning: t('timerRunning'),
    timerLast: t('timerLast'),
    notices: {
      compacted: (_scope, before, after) =>
        t('compacted', {
          before: formatTokens(tag, before),
          after: formatTokens(tag, after),
        }),
    },
    commandGroups: { commands: t('group.commands'), consent: t('group.consent') },
    commandNeedsText: (name) => t('commandNeedsText', { name }),
    commandUseExample: (title) => t('commandUseExample', { title }),
    commandDescriptions: {
      compact: t('cmd.compact'),
      new: t('cmd.new'),
      stop: t('cmd.stop'),
      autopilot: t('cmd.autopilot'),
      ask: t('cmd.ask'),
      askAll: t('cmd.askAll'),
      readOnly: t('cmd.readOnly'),
      think: (levels) => t('cmd.think', { levels }),
    },
    thinking: t('thinking'),
    thinkingLevels: {
      off: t('thinking.off'),
      none: t('thinking.none'),
      low: t('thinking.low'),
      medium: t('thinking.medium'),
      high: t('thinking.high'),
      xhigh: t('thinking.xhigh'),
      max: t('thinking.max'),
    },
    // ── a fact of the memory saved, changed or forgotten (the card in the answer) ──
    memorySaved: t('memorySaved'),
    memoryUpdated: t('memoryUpdated'),
    memoryForgotten: t('memoryForgotten'),
    memoryUndo: t('memoryUndo'),
    memoryUndone: t('memoryUndone'),
    // ── a change of the app: the consent card, the note with Undo, the settings card ──
    approvalLeadSetting: t('approvalLeadSetting'),
    approvalLeadAction: t('approvalLeadAction'),
    changeNow: t('changeNow'),
    changeNext: t('changeNext'),
    changeAddress: t('changeAddress'),
    valueOn: t('valueOn'),
    valueOff: t('valueOff'),
    changeMade: t('changeMade'),
    changeDone: t('changeDone'),
    changeSince: t('changeSince'),
    changeNextMessage: t('changeNextMessage'),
    // ── a site the assistant asks to read ──
    siteLead: t('siteLead'),
    siteOnce: t('siteOnce'),
    siteAlways: t('siteAlways'),
    siteNo: t('siteNo'),
    siteAlwaysNote: t('siteAlwaysNote'),
    hostSettingsTitle: t('hostSettingsTitle'),
    hostSettingsBuiltIn: t('hostSettingsBuiltIn'),
    hostSettingsLead: t('hostSettingsLead'),
    hostSettingsSwitch: t('hostSettingsSwitch'),
    hostSettingsNote: t('hostSettingsNote'),
    hostSettingsAsk: t('hostSettingsAsk'),
    hostSettingsReads: t('hostSettingsReads'),
    hostSettingsLook: t('hostSettingsLook'),
    hostSettingsLookText: t('hostSettingsLookText'),
    hostSettingsSet: t('hostSettingsSet'),
    hostSettingsSetText: t('hostSettingsSetText'),
    hostSettingsPermission: (name) => t('hostSettingsPermission', { name }),
    searchChats: t('searchChats'),
    searchFiles: t('searchFiles'),
    searchClear: t('searchClear'),
    searching: t('searching'),
    searchNothing: t('searchNothing'),
    searchUnread: t('searchUnread'),
    searchInTitle: (count) => t('searchInTitle', { count }),
    searchInMessages: (count) => t('searchInMessages', { count }),
    searchByName: (count) => t('searchByName', { count }),
    searchInText: (count) => t('searchInText', { count }),
    searchMatches: (count) => t('searchMatches', { count }),
    searchResults: (count) => t('searchResults', { count }),
    historyEmpty: t('historyEmpty'),
    chatNotHere: t('chatNotHere'),
    chatUnsaved: {
      full: t('chatUnsaved.full'),
      outdated: t('chatUnsaved.outdated'),
      other: t('chatUnsaved.other'),
    },
    chatUnsavedElsewhere: (title) => t('chatUnsavedElsewhere', { title }),
    chatUnsavedOpen: t('chatUnsavedOpen'),
    chatCopy: t('chatCopy'),
    chatCopied: t('chatCopied'),
    chatCopySpeakers: {
      user: t('chatCopySpeakers.user'),
      assistant: t('chatCopySpeakers.assistant'),
    },
    chatSaveRetry: t('chatSaveRetry'),
    chatPageReload: t('chatPageReload'),
    chatNotDeleted: (title) => t('chatNotDeleted', { title }),
    chatNotForgotten: (title) => t('chatNotForgotten', { title }),
    chatUnsavedMany: (count) => t('chatUnsavedMany', { count }),
    chatReloadLoses: t('chatReloadLoses'),
    chatStillUnsaved: t('chatStillUnsaved'),
    chatSaveReasons: {
      full: t('chatSaveReasons.full'),
      outdated: t('chatSaveReasons.outdated'),
      other: t('chatSaveReasons.other'),
    },
    chatCopiedFile: (name) => t('chatCopiedFile', { name }),
    chatFileName: t('chatFileName'),
    deleteChat: t('deleteChat'),
    messagesCount: (count) => t('messagesCount', { count }),
    approvalLead: t('approvalLead'),
    approve: t('approve'),
    alwaysAllow: t('alwaysAllow'),
    deny: t('deny'),
    declinedReason: t('declinedReason'),
    readOnlyTool: t('readOnlyTool'),
    consentWaiting: t('consentWaiting'),
    consentAllowed: t('consentAllowed'),
    consentDenied: (reason) => (reason ? t('consentDeniedReason', { reason }) : t('consentDenied')),
    consentUnanswered: t('consentUnanswered'),
    // ── an MCP server's question to the person (elicitation; forms only - URL mode is not
    // declared, so its labels are not mounted). A helper cannot ask (the core's default).
    elicitationTitle: t('elicitTitle'),
    elicitationLead: (server) => t('elicitLead', { server }),
    elicitationLeadHelper: (server) => t('elicitLead', { server }),
    elicitationDuring: t('elicitDuring'),
    elicitationCount: (index, total) => t('imageCount', { index, total }),
    elicitationFrom: (server) => t('elicitFrom', { server }),
    elicitationRequired: t('elicitRequired'),
    elicitationChoose: t('elicitChoose'),
    elicitationSubmit: t('elicitSubmit'),
    elicitationDecline: t('elicitDecline'),
    elicitationCancel: t('cancel'),
    elicitationErrors: {
      required: (field) => t('elicitErr.required', { field }),
      tooShort: (field, limit) => t('elicitErr.tooShort', { field, limit: limit ?? '' }),
      tooLong: (field, limit) => t('elicitErr.tooLong', { field, limit: limit ?? '' }),
      email: (field) => t('elicitErr.email', { field }),
      uri: (field) => t('elicitErr.uri', { field }),
      date: (field) => t('elicitErr.date', { field }),
      dateTime: (field) => t('elicitErr.dateTime', { field }),
      notNumber: (field) => t('elicitErr.notNumber', { field }),
      notInteger: (field) => t('elicitErr.notInteger', { field }),
      belowMinimum: (field, limit) => t('elicitErr.belowMinimum', { field, limit: limit ?? '' }),
      aboveMaximum: (field, limit) => t('elicitErr.aboveMaximum', { field, limit: limit ?? '' }),
      notAnOption: (field) => t('elicitErr.notAnOption', { field }),
      tooFew: (field, limit) => t('elicitErr.tooFew', { field, limit: limit ?? '' }),
      tooMany: (field, limit) => t('elicitErr.tooMany', { field, limit: limit ?? '' }),
    },
    elicitationFix: (count) => t('elicitFix', { count }),
    elicitationExpiresIn: (time) => t('elicitExpiresIn', { time }),
    elicitationExpires: t('elicitExpires'),
    elicitationAutomatic: (server, reason) => t('elicitAutomatic', { server, reason }),
    // What the person can act on: no answer in time, the run stopped, too many questions, a helper,
    // an answer that did not fit - and the rest is "could not be shown here".
    elicitationReasons: {
      timeout: t('elicitReason.timeout'),
      'step-timeout': t('elicitReason.timeout'),
      aborted: t('elicitReason.stopped'),
      stopped: t('elicitReason.stopped'),
      'cap-per-call': t('elicitReason.caps'),
      'cap-per-run': t('elicitReason.caps'),
      'unsupported-schema': t('elicitReason.cannotShow'),
      'unsupported-mode': t('elicitReason.cannotShow'),
      'insecure-url': t('elicitReason.cannotShow'),
      'invalid-request': t('elicitReason.cannotShow'),
      subagent: t('elicitReason.subagent'),
      'handler-error': t('elicitReason.cannotShow'),
      'invalid-answer': t('elicitReason.invalidAnswer'),
      'after-failure': t('elicitReason.cannotShow'),
      'no-tool-call': t('elicitReason.cannotShow'),
    },
    elicitationDismiss: t('dismiss'),
    // ── an MCP server's skill before its text reaches the model (the consent card). The app sets
    // neither `consent: 'ask'` nor `dynamic`: their sentences are not mounted.
    skillConsentLead: (server, skill) => t('skillLead', { server, skill }),
    skillConsentSize: (bytes, count) =>
      count > 0
        ? t('skillSizeFiles', { size: formatBytes(tag, bytes), count })
        : t('skillSize', { size: formatBytes(tag, bytes) }),
    skillConsentByUri: t('skillByUri'),
    skillConsentNested: (enclosing) => t('skillNested', { enclosing }),
    skillConsentPreview: t('skillPreview'),
    skillConsentFiles: (paths, count) =>
      count > 0 ? t('skillFilesMore', { paths, count }) : t('skillFiles', { paths }),
    skillConsentNote: (server) => t('skillNote', { server }),
    skillConsentAllow: t('approve'),
    skillConsentAlways: t('skillAlways'),
    skillConsentDeny: t('deny'),
    skillConsentDeclined: t('skillDeclined'),
    // ── MCP Apps: a tool's own interface in its frame, the requests it makes. Full screen,
    // downloads and the model's answers for an app are not offered: their labels are not mounted.
    appFrom: (server) => t('appFrom', { server }),
    appSandboxed: t('appSandboxed'),
    appSandboxedOrigin: t('appSandboxedOrigin'),
    appSandboxOrigin: (origin) => t('appSandboxOrigin', { origin }),
    appSandboxFallback: (reason) => t('appSandboxFallback', { reason }),
    appSandboxReasons: {
      invalid: t('appReason.config'),
      insecure: t('appReason.config'),
      'same-origin': t('appReason.config'),
      'no-page-origin': t('appReason.config'),
      'server-name': t('appReason.config'),
      'too-many-origins': t('appReason.origins'),
      'no-answer': t('appReason.noAnswer'),
    },
    appSandboxBroken: t('appSandboxBroken'),
    appWaiting: t('appWaiting'),
    appWaitingFocus: t('appWaitingFocus'),
    appPromptsLabel: (server) => t('appPromptsLabel', { server }),
    appTag: t('appTag'),
    appsCount: (count) => t('appsCount', { count }),
    appLoading: t('appLoading'),
    appFailed: (reason) => t('appFailed', { reason }),
    appUnavailable: (server) => t('appUnavailable', { server }),
    appHidden: t('appHidden'),
    appShow: t('appShow'),
    appMenu: t('appMenu'),
    appReload: t('appReload'),
    appOpenPanel: t('appOpenPanel'),
    appTaller: t('appTaller'),
    appHide: t('appHide'),
    appServedBy: (server, uri) => t('appServedBy', { server, uri }),
    appInPanel: t('appInPanel'),
    appBringBack: t('appBringBack'),
    appClosePanel: t('appClosePanel'),
    appPanelNote: (server) => t('appPanelNote', { server }),
    appFrameName: (server) => t('appFrameName', { server }),
    appRan: (names) => t('appRan', { names }),
    appRefused: t('appRefused'),
    approvalLeadApp: (server) => t('approvalLeadApp', { server }),
    approvalFromApp: (server, readOnly) =>
      readOnly ? t('approvalFromAppRead', { server }) : t('approvalFromAppWrite', { server }),
    appLinkLead: (server) => t('appLinkLead', { server }),
    appLinkNote: t('appLinkNote'),
    appLinkOpen: t('appLinkOpen'),
    appCancel: t('cancel'),
    appMessageLead: (server) => t('appMessageLead', { server }),
    appMessageNote: t('appMessageNote'),
    appMessageAccept: t('appMessageAccept'),
    appMessageDiscard: t('appMessageDiscard'),
    // ── the assistant's questions (ask_user): the card, its outcomes, another tab's ──
    questionLead: t('questionLead'),
    questionCount: (index, total) => t('imageCount', { index, total }),
    questionSeveral: t('questionSeveral'),
    questionSend: t('send'),
    questionOther: t('questionOther'),
    questionOtherLabel: t('questionOtherLabel'),
    questionSkip: t('questionSkip'),
    // ── the page context the composer shares (its chip) ──
    pageContextSharing: t('pageContextSharing'),
    pageContextNotSharing: t('pageContextNotSharing'),
    pageContextDontShare: t('pageContextDontShare'),
    pageContextAskedOnSend: t('pageContextAskedOnSend'),
    questionExpiresIn: (time) => t('questionExpiresIn', { time }),
    questionRemote: t('questionRemote'),
    questionAutomatic: (reason) => t('questionAutomatic', { reason }),
    // A stop is never said (the person stopped it); a question cannot wait in a page (cannot-park):
    // both are the failure the app can name.
    questionReasons: {
      timeout: t('questionReasonTimeout'),
      stopped: t('questionReasonFailed'),
      'handler-error': t('questionReasonFailed'),
      'invalid-answer': t('questionReasonFailed'),
      'cannot-park': t('questionReasonFailed'),
    },
    questionDismiss: t('dismiss'),
    queuedWaiting: t('queuedWaiting'),
    queuedForSession: (heldBy) =>
      heldBy === 'this-tab' ? t('queuedForSessionRun') : t('queuedForSessionTab'),
    queuedForOtherTab: t('queuedForOtherTab'),
    noteAt: { round: t('noteRound'), step: t('noteStep'), final: t('noteFinal') },
    undelivered: (count) => t('undelivered', { count }),
    sendUndelivered: t('sendUndelivered'),
    discardUndelivered: t('discardUndelivered'),
    // ── another tab of the app (an installed window and a browser tab share the chats) ──
    remoteRunning: t('remoteRunning'),
    remoteWaitingConsent: t('remoteWaitingConsent'),
    remoteGone: t('remoteGone'),
    sessionBusy: (heldBy) => (heldBy === 'this-tab' ? t('sessionBusyRun') : t('sessionBusyTab')),
    tooManyChatsAnswering: (count) => t('tooManyChatsAnswering', { count }),
    deviceModelBusy: t('deviceModelBusy'),
    chatNewAnswer: t('chatNewAnswer'),
    deleteAnsweringChat: t('deleteAnsweringChat'),
    stopAll: t('stopAll'),
    fromAnotherTab: t('fromAnotherTab'),
    failed: t('failed'),
    toolUnfinished: t('toolUnfinished'),
    toolCostTitle: t('toolCostTitle'),
    tierNames: {
      light: t('tier.light'),
      standard: t('tier.standard'),
      strong: t('tier.strong'),
    },
    tierReasons: {
      planned: t('tierReason.planned'),
      default: t('tierReason.default'),
      fallback: t('tierReason.fallback'),
    },
    escalationReasons: {
      blocked: t('escalation.blocked'),
      'empty-result': t('escalation.emptyResult'),
      'tool-arguments': t('escalation.toolArguments'),
      'output-cut': t('escalation.outputCut'),
      error: t('escalation.error'),
    },
    escalated: (from, to, reason) => t('escalated', { from, to, reason }),
    escalatedAttemptText: t('escalatedAttemptText'),
    escalations: (count) => t('escalations', { count }),
    graphOpen: t('graphOpen'),
    graphVersion: (count) => t('graphVersion', { count }),
    graphByPlanner: t('graphByPlanner'),
    graphByEditor: t('graphByEditor'),
    graphTriggers: {
      failure: t('graphTriggers.failure'),
      review: t('graphTriggers.review'),
      message: t('graphTriggers.message'),
      wave: t('graphTriggers.wave'),
    },
    graphEditRefused: t('graphEditRefused'),
    graphEditPending: t('graphEditPending'),
    graphOpenStudio: t('graphOpenStudio'),
    graphDownload: t('graphDownload'),
    graphSummary: t('graphSummary'),
    graphNodes: t('graphNodes'),
    graphConnections: t('graphConnections'),
    graphVisitsPerNode: t('graphVisitsPerNode'),
    graphTotalRuns: t('graphTotalRuns'),
    graphMaxEdits: t('graphMaxEdits'),
    graphVisitsUsed: t('graphVisitsUsed'),
    graphNote: t('graphNote'),
    graphVisits: (count) => t('graphVisits', { count }),
    graphRunStatus: {
      running: t('graphRunStatus.running'),
      done: t('graphRunStatus.done'),
      failed: t('graphRunStatus.failed'),
      stopped: t('graphRunStatus.stopped'),
    },
    graphNotRun: t('graphNotRun'),
    graphVisitOf: (name, visit) => t('graphVisitOf', { name, visit }),
    graphVisitTask: t('graphVisitTask'),
    graphVisitGot: t('graphVisitGot'),
    graphVisitDid: t('graphVisitDid'),
    graphVisitAnswer: t('graphVisitAnswer'),
    graphVisitFailed: t('graphVisitFailed'),
    graphVisitRoute: (route) => t('graphVisitRoute', { route }),
    graphVisitWhy: t('graphVisitWhy'),
    graphPickNode: t('graphPickNode'),
    // The words on the graph's node cards (keys of `more`, as the subagent's below).
    ...(has('pipelineEntry') ? { graphEntry: t('pipelineEntry') } : {}),
    ...(has('pipelineDefaultModel') ? { graphDefaultModel: t('pipelineDefaultModel') } : {}),
    ...(has('pipelineActivityPlanning') ? { graphPlanning: t('pipelineActivityPlanning') } : {}),
    ...(has('pipelineActivityReplanning')
      ? { graphReplanning: t('pipelineActivityReplanning') }
      : {}),
    ...(has('pipelineActivityAnswering') ? { graphAnswering: t('pipelineActivityAnswering') } : {}),
    ...(has('pipelineActivityTool')
      ? { graphUsingTool: (name: string) => t('pipelineActivityTool', { name }) }
      : {}),
    graphSkippedBy: {
      ...(has('pipelineSkippedBy.maxRuns') ? { maxRuns: t('pipelineSkippedBy.maxRuns') } : {}),
      ...(has('pipelineSkippedBy.maxNodeVisits')
        ? { maxNodeVisits: t('pipelineSkippedBy.maxNodeVisits') }
        : {}),
    },
    subagents: (count) => t('subagents', { count }),
    agents: (count) => t('agents', { count }),
    agentsTitle: t('agentsTitle'),
    agentsNone: t('agentsNone'),
    // A subagent's row and the files panel's menu. Keys of `more` (optional in a host's own
    // catalog): where one is missing, the English of `defaultLabels` stays.
    ...(has('subagentHelper') ? { subagentHelper: t('subagentHelper') } : {}),
    subagentStatus: {
      ...(has('subagentStatus.running') ? { running: t('subagentStatus.running') } : {}),
      ...(has('subagentStatus.done') ? { done: t('subagentStatus.done') } : {}),
      error: t('graphRunStatus.failed'),
      ...(has('subagentStatus.stopped') ? { stopped: t('subagentStatus.stopped') } : {}),
    },
    ...(has('subagentStatus.stopped') ? { subagentStopped: t('subagentStatus.stopped') } : {}),
    ...(has('subagentTokens')
      ? { subagentTokens: (tokens: string) => t('subagentTokens', { tokens }) }
      : {}),
    ...(has('subagentTools')
      ? { subagentTools: (names: string) => t('subagentTools', { names }) }
      : {}),
    ...(has('subagentNoTools') ? { subagentNoTools: t('subagentNoTools') } : {}),
    ...(has('stopSubagent') ? { stopSubagent: t('stopSubagent') } : {}),
    ...(has('subagentStarting') ? { subagentStarting: t('subagentStarting') } : {}),
    ...(has('subagentStep')
      ? {
          subagentStep: (place: string, step: string) => t('subagentStep', { place, step }),
        }
      : {}),
    ...(has('pipelineActivityAnswering')
      ? { subagentWriting: t('pipelineActivityAnswering') }
      : {}),
    ...(has('filesMenu') ? { filesMenu: t('filesMenu') } : {}),
    ...(has('filesDownloadAll') ? { filesDownloadAll: t('filesDownloadAll') } : {}),
    ...(has('filesDeleteAll') ? { filesDeleteAll: t('filesDeleteAll') } : {}),
    ...(has('filesDeleteAllConfirm') ? { filesDeleteAllConfirm: t('filesDeleteAllConfirm') } : {}),
    ...(has('filesZipTooLarge')
      ? { filesZipTooLarge: (mb: number) => t('filesZipTooLarge', { mb }) }
      : {}),
    ...(has('filesZipFailed') ? { filesZipFailed: t('filesZipFailed') } : {}),
    ...(has('filesDeleteFailed') ? { filesDeleteFailed: t('filesDeleteFailed') } : {}),
    ...(has('filesNote') ? { filesNote: t('filesNote') } : {}),
    ...(has('resizeHistory') ? { resizeHistory: t('resizeHistory') } : {}),
    ...(has('resizeFiles') ? { resizeFiles: t('resizeFiles') } : {}),
    attemptTag: (n) => t('attemptTag', { n }),
    replayed: t('replayed'),
    replayedTitle: t('replayedTitle'),
    replanFailed: t('replanFailed'),
    // ── files, attachments, what an answer wrote or made ──
    files: t('files'),
    showFiles: t('showFiles'),
    attachments: t('attachments'),
    dropHint: t('dropHint'),
    attach: t('attach'),
    attachTitle: t('attachTitle'),
    attachmentsOnly: t('attachmentsOnly'),
    remove: (name) => t('remove', { name }),
    tooLarge: (name, mb) => t('tooLarge', { name, mb }),
    tooManyPixels: (name, mp) => t('tooManyPixels', { name, mp }),
    binaryText: (name) => t('binaryText', { name }),
    downscaledFrom: (size) => t('downscaledFrom', { size }),
    convertedFrom: (name) => t('convertedFrom', { name }),
    tooManyImages: (names, max) => t('tooManyImages', { names, max }),
    messageTooLarge: (names, mb) => t('messageTooLarge', { names, mb }),
    pastedText: (count) => t('pastedText', { count }),
    dictatedText: (count) => t('dictatedText', { count }),
    inputCount: (n, max) => t('inputCount', { n, max }),
    inputLimit: (count) => t('inputLimit', { count }),
    inputLimitReached: (count) => t('inputLimitReached', { count }),
    longTextRefused: (count) => t('longTextRefused', { count }),
    inputLimitFull: (count) => t('inputLimitFull', { count }),
    pastedAsFile: (count) => t('pastedAsFile', { count }),
    dictatedAsFile: (count) => t('dictatedAsFile', { count }),
    attachmentSaveFailed: (names) => t('attachmentSaveFailed', { names }),
    noAttachmentsWhileBusy: t('noAttachmentsWhileBusy'),
    sendWhenReady: t('sendWhenReady'),
    sendWhenReadyButton: t('sendWhenReadyButton'),
    cancelSendWhenReady: t('cancelSendWhenReady'),
    notSentFailed: t('notSentFailed'),
    notSentUnavailable: t('notSentUnavailable'),
    notSentDisabled: t('notSentDisabled'),
    filesEmpty: t('filesEmpty'),
    upload: t('upload'),
    download: t('download'),
    delete: t('delete'),
    preview: t('preview'),
    bytes: (n) => formatBytes(tag, n),
    mediaImage: (path) => t('mediaImage', { path }),
    mediaReferences: (names) => t('mediaReferences', { names }),
    mediaReferencesUnused: (names) => t('mediaReferencesUnused', { names }),
    imageOpen: (name) => t('imageOpen', { name }),
    imagePrevious: t('imagePrevious'),
    imageNext: t('imageNext'),
    imageZoom: t('imageZoom'),
    imageCount: (index, total) => t('imageCount', { index, total }),
    mediaFile: (path) => t('mediaImage', { path }),
    // "Pictures made": the pictures, not the calls - a generation that failed made none, and a
    // run whose only call failed says nothing here (the chat says why it failed).
    usageMedia: (_calls, made) =>
      made.imagesGenerated > 0 ? t('usageMedia', { count: made.imagesGenerated }) : '',
    usageDecisions: (count) => t('usageDecisions', { count }),
    decisionAccepted: (choice, confidence) => t('decisionAccepted', { choice, confidence }),
    decisionFellBack: (reason, detail) =>
      `${t('decisionFellBack', { reason })}${detail ? ` (${detail})` : ''}`,
    decisionReasons: {
      'low-confidence': t('decision.lowConfidence'),
      'invalid-choice': t('decision.invalidChoice'),
      'invalid-confidence': t('decision.invalidConfidence'),
      error: t('decision.error'),
      timeout: t('decision.timeout'),
      'needs-model': t('decision.needsModel'),
    },
    filesWritten: (count) => t('filesWritten', { count }),
    filesNamed: (count) => t('filesNamed', { count }),
    filesCount: (count) => t('filesCount', { count }),
    showInFiles: t('showInFiles'),
    // HTML, Markdown, CSV and JSON are names, the same in every language.
    fileKinds: {
      image: t('kind.image'),
      code: t('kind.text'),
      text: t('kind.text'),
      file: t('kind.file'),
    },
    fileOpen: (name) => t('fileOpen', { name }),
    fileLinkOpen: (text, name) =>
      text.trim() === name ? t('fileOpen', { name }) : t('fileLinkOpen', { text, name }),
    fileClose: () => t('closePreview'),
    fileDownload: (name) => t('fileDownload', { name }),
    fileGone: t('fileGone'),
    fileNoPreview: t('fileNoPreview'),
    fileCut: (chars) => t('fileCut', { chars }),
    fileShowRest: t('fileShowRest'),
    fileShowLess: t('fileShowLess'),
    fileRendered: t('fileRendered'),
    fileSource: t('fileSource'),
    closePreview: t('closePreview'),
    fileLines: (count) => t('fileLines', { count }),
    htmlFrameTitle: t('htmlFrameTitle'),
    htmlSourceNote: t('htmlSourceNote'),
    htmlSandboxed: t('htmlSandboxed'),
    htmlNoNetwork: t('htmlNoNetwork'),
    // The app's previews never run a page's scripts (`ui/HtmlFilePreview.tsx`).
    htmlScripts: () => t('htmlScriptsOff'),
    htmlLinkedFiles: (names) => t('htmlLinkedFiles', { names }),
    htmlTooLarge: t('htmlTooLarge'),
    htmlTaller: t('htmlTaller'),
    htmlShorter: t('htmlShorter'),
    htmlFrameName: (path) => t('fileOpen', { name: path }),
    // Models on this device (`<DeviceModels>`): sizes reach the phrases written by `bytes`.
    deviceModels: {
      title: t('dm.title'),
      bytes: (n) => formatModelSize(tag, n),
      size: (size) => t('dm.size', { size }),
      sizeMemory: (size, memory) => t('dm.sizeMemory', { size, memory }),
      onDevice: t('dm.onDevice'),
      partial: t('dm.partial'),
      selected: t('dm.selected'),
      licence: t('dm.licence'),
      licenceOnCard: t('dm.licenceOnCard'),
      nonCommercial: t('dm.nonCommercial'),
      commercialLimited: t('dm.commercialLimited'),
      fitHeavy: t('dm.fitHeavy'),
      fitUnknown: t('dm.fitUnknown'),
      fitTooBig: t('dm.fitTooBig'),
      fitUnsupported: t('dm.fitUnsupported'),
      download: t('dm.download'),
      resume: t('dm.resume'),
      stop: t('dm.stop'),
      delete: t('dm.delete'),
      cancel: t('cancel'),
      progress: (percent) => t('dm.progress', { percent }),
      progressBytes: (loaded, total) => t('dm.progressBytes', { loaded, total }),
      stopped: t('dm.stopped'),
      failed: t('dm.failed'),
      ready: (model, size) => t('dm.ready', { model, size }),
      kept: t('dm.kept'),
      mayEvict: t('dm.mayEvict'),
      consentTitle: (model) => t('dm.consentTitle', { model }),
      consentText: (size) => t('dm.consentText', { size }),
      consentFrom: (hosts) => t('dm.consentFrom', { hosts }),
      consentLicence: t('dm.consentLicence'),
      consentOk: (size) => t('dm.consentOk', { size }),
      deleteAsk: (model, size) => t('dm.deleteAsk', { model, size }),
      total: (size) => t('dm.total', { size }),
      overLimit: (total, limit) => t('dm.overLimit', { total, limit }),
      overLimitAfter: (total, limit) => t('dm.overLimitAfter', { total, limit }),
      showAll: t('dm.showAll'),
      showFewer: t('dm.showFewer'),
      groupChat: t('dm.groupChat'),
      groupImages: t('dm.groupImages'),
      groupSpeechToText: t('dm.groupSpeechToText'),
      groupTextToSpeech: t('dm.groupTextToSpeech'),
      groupEmbeddings: t('dm.groupEmbeddings'),
      groupOther: t('dm.groupOther'),
    },
  }
}
