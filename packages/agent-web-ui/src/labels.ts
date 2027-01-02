import type {
  DecisionFallbackReason,
  EscalationReason,
  ModelTier,
  TierReason,
  ToolApprovalMode,
} from '@dudko.dev/agent-web'
import { defaultNoticeTexts, type NoticeTexts } from './composer.js'
import type { ElicitationIssueKind, ElicitationOutcomeReason } from './elicitation.js'
import type { FileKind } from './file-kinds.js'
import type { McpAppSandboxReason } from './mcp-app.js'
import type { QuestionOutcomeReason } from './questions.js'
import type { AgentStatus } from './types.js'

/**
 * Every string the pre-styled components render — override any of them for
 * another language or wording, per component (`labels` prop) or for a whole
 * tree (`<AgentLabelsProvider>`). Counted phrases are functions, so languages
 * with several plural forms can say them properly.
 */
export interface AgentLabels {
  // ── chat panel ─────────────────────────────────────────────────────────────
  emptyState: string
  status: Record<AgentStatus, string>
  history: string
  newChat: string
  files: string
  totalUsage: string
  showHistory: string
  showFiles: string
  close: string

  // ── transcript ─────────────────────────────────────────────────────────────
  steps: (n: number) => string
  toolCalls: (n: number) => string
  subagents: (n: number) => string
  skillsUsed: (names: string) => string
  /** "learned: a, b" - lessons the agent wrote down in this run. */
  learnedNow: (names: string) => string
  /** "2 web requests" - what the model fetched in this run. */
  fetches: (n: number) => string
  /** Why a web request was refused. */
  fetchRefused: (reason: string) => string
  answerThoughts: string
  /** In place of the answer of a run that was stopped before it wrote any (`ChatMessage.stopped`). */
  answerStopped: string
  /** Under an answer saved while it was written and read again with its run gone (`ChatMessage.interrupted`). */
  answerInterrupted: string
  stepThoughts: string
  usageTitle: string
  /** The short words of that line, each before its number: "in 12k · out 456 · think 120". */
  tokensIn: string
  tokensOut: string
  tokensThink: string
  tokensCached: string
  attachments: string
  planned: string
  replanned: (mode: string, reason: string) => string

  // ── notebook (the agent's own lessons) ─────────────────────────────────────
  notebookTitle: string
  notebookEmpty: string
  notebookForget: string
  notebookRevision: (n: number) => string
  /** Before the sources a lesson came from. */
  notebookFrom: string

  // ── memory cards (a fact the host's app saved, changed or forgot: `MemoryCard`) ──
  /** Before a fact that was just saved. */
  memorySaved: string
  /** Before a fact that was just changed. */
  memoryUpdated: string
  /** Before a fact that was just forgotten. */
  memoryForgotten: string
  /** The card's button that takes it back. */
  memoryUndo: string
  /** In place of the button once it was taken back. */
  memoryUndone: string

  // ── composer ───────────────────────────────────────────────────────────────
  placeholder: string
  /** The message box's placeholder when it takes text only (no attachments: `textOnly`). */
  placeholderTextOnly: string
  listening: string
  message: string
  dropHint: string
  attach: string
  attachTitle: string
  commands: string
  commandsTitle: string
  send: string
  stop: string
  dismiss: string
  remove: (name: string) => string
  dictate: string
  dictateTitle: string
  stopDictation: string
  /**
   * The mic button's name while it listens: that it listens, and that a tap finishes (the title
   * stays `stopDictation`).
   */
  micListening: string
  microphone: string
  /** While a recording recognizer waits for its model (`useSpeechToText().finishing`). */
  transcribing: string
  /** The microphone was refused (`not-allowed`): how to allow it again. */
  micDenied: string
  /** No microphone on the device (`audio-capture`). */
  micMissing: string
  /** The microphone is held by another app (`busy`). */
  micBusy: string
  /** No recording here at all (`unsupported`: an insecure page, no `MediaRecorder`). */
  micUnsupported: string
  /** A dictation that failed without words of its own. */
  dictationFailed: string
  /**
   * A recording, in words: the title of a chat a voice message starts (until its transcript is
   * there), the name a screen reader gives a message that is only a recording.
   */
  voiceMessage: string
  /** The length shown beside a voice message's player (`formatClock`: "0:07"). */
  audioDuration: (clock: string) => string
  model: string
  thinking: string
  toolConsent: string
  modes: Record<ToolApprovalMode, { label: string; hint: string }>
  timerRunning: string
  timerLast: string
  /** The agents chip: "2 agents" (running ones), its menu's heading, and an empty menu. */
  agents: (n: number) => string
  agentsTitle: string
  agentsNone: string
  /** Banners: a limit stopped the run / the context was compacted. */
  notices: NoticeTexts
  /** No longer shown: a message of attachments only is shown as its attachments, with no text. */
  attachmentsOnly: string
  seeAttachments: string
  tooLarge: (name: string, mb: number) => string
  /** A picture with more pixels than `attachments.imageMaxSourcePixels` (in millions). */
  tooManyPixels: (name: string, megapixels: number) => string
  binaryText: (name: string) => string
  /** An attachment's note: an image sent smaller (`size` is `bytes` of the original). */
  downscaledFrom: (size: string) => string
  /** An attachment's note: a file sent as the text `convertFile` made of it. */
  convertedFrom: (name: string) => string
  /** Files left out: the message has `attachments.maxImages` pictures (`names`: up to three). */
  tooManyImages: (names: string, max: number) => string
  /** Files left out: the message would carry more than `attachments.maxTotalBytes` (in MB). */
  messageTooLarge: (names: string, mb: number) => string
  /** A paste too long for the message box, as an attachment's note (`longText`): its length. */
  pastedText: (chars: number) => string
  /** The same for a dictation too long for the box. */
  dictatedText: (chars: number) => string
  /** The box's counter near its limit (`longText`): "3,650 / 4,000". */
  inputCount: (count: number, max: number) => string
  /** The counter's label (its tooltip and accessible name). */
  inputLimit: (max: number) => string
  /** Said (politely, to a screen reader too) when the box is full. */
  inputLimitReached: (max: number) => string
  /** The same with attachments off: no file is promised. */
  inputLimitFull: (max: number) => string
  /** Said to a screen reader when a paste (or any insertion) became a file: its length. */
  pastedAsFile: (chars: number) => string
  /** The same for a dictation that became a file. */
  dictatedAsFile: (chars: number) => string
  /** A long paste with attachments off: it is not inserted, and not cut either. */
  longTextRefused: (max: number) => string
  /**
   * An attachment could not be written into the workspace (no room, too large, an error): the
   * message was NOT sent and everything stays in the composer.
   */
  attachmentSaveFailed: (names: string) => string
  commandGroups: { commands: string; consent: string; skills: string }
  /**
   * Enter on a command that needs text (`SlashCommand.args: 'required'`, or a 'prefix' command)
   * with nothing after its name - and a command like that picked from the menu: what to do. The
   * composer adds the command's `argsHint` (else its description) after it.
   */
  commandNeedsText: (name: string) => string
  /** The button that puts one of a command's `examples` in the box (its first line). */
  commandUseExample: (title: string) => string
  commandDescriptions: {
    compact: string
    new: string
    stop: string
    autopilot: string
    ask: string
    askAll: string
    readOnly: string
    think: (levels: string) => string
    /** "/voice": start a conversation by voice. */
    voice: string
  }
  /** `off` = the provider's default; `none` = thinking switched off. */
  thinkingLevels: {
    off: string
    none: string
    low: string
    medium: string
    high: string
    /**
     * Optional, so that a host's complete labels written before these levels existed still type;
     * absent, the chat says the English default.
     */
    xhigh?: string
    max?: string
  }

  // ── files panel ────────────────────────────────────────────────────────────
  filesEmpty: string
  upload: string
  download: string
  delete: string
  preview: string
  bytes: (n: number) => string

  // ── search over chats and files ───────────────────────────────────────────
  /** The chats panel's search field: its name and placeholder. */
  searchChats: string
  /** The Files panel's search field. */
  searchFiles: string
  searchClear: string
  searching: string
  searchNothing: string
  /** Under the results: a chat or a file could not be read. */
  searchUnread: string
  /** Headings of the groups of results. */
  searchInTitle: (count: number) => string
  searchInMessages: (count: number) => string
  searchByName: (count: number) => string
  searchInText: (count: number) => string
  /** Under a chat found with its messages: how many places hold a word looked for. */
  searchMatches: (count: number) => string
  /** Said to a screen reader when a search ends with results. */
  searchResults: (count: number) => string

  // ── chat history ───────────────────────────────────────────────────────────
  historyEmpty: string
  /**
   * The chat the host asked for (`chatId`, the element's `chat`) is not saved on this device:
   * nothing is opened or created.
   */
  chatNotHere: string
  /** The latest changes of the open chat were not saved, by why (`saveFailureReason`). */
  chatUnsaved: Record<'full' | 'outdated' | 'other', string>
  /** A chat left for another one has changes that were not saved. */
  chatUnsavedElsewhere: (title: string) => string
  /** Go back to that chat. */
  chatUnsavedOpen: string
  /** Copy the unsaved chat as text, to keep it; `chatCopied` once done. */
  chatCopy: string
  chatCopied: string
  /** Who said what in the copied text. */
  chatCopySpeakers: { user: string; assistant: string }
  /** Try the save again. */
  chatSaveRetry: string
  /** Reload an out-of-date page. */
  chatPageReload: string
  chatNotDeleted: (title: string) => string
  /** A chat was deleted and the agent's memory of it could not be cleared. */
  chatNotForgotten: (title: string) => string
  /** Several chats have changes that were not saved. */
  chatUnsavedMany: (count: number) => string
  /** Under the line of chats not on screen, on a page that is out of date. */
  chatReloadLoses: string
  /** "Try again" did not save: said with the reason (`chatSaveReasons`). */
  chatStillUnsaved: string
  /** Why a save failed, in a few words. */
  chatSaveReasons: Record<'full' | 'outdated' | 'other', string>
  /** The clipboard refused: the chat went to a file instead. */
  chatCopiedFile: (name: string) => string
  /** The name of that file. */
  chatFileName: string
  deleteChat: string
  messagesCount: (n: number) => string

  // ── a change of the app the assistant asks for (`ApprovalView.change`) ─────
  approvalLeadSetting: string
  approvalLeadAction: string
  /** Before a setting's current value and its new one. */
  changeNow: string
  changeNext: string
  changeAddress: string
  /** A setting that is on or off. */
  valueOn: string
  valueOff: string

  // ── the change made, under the answer (with `memoryUndo` / `memoryUndone`) ──
  changeMade: string
  changeDone: string
  /** Something else changed it since: nothing to undo. */
  changeSince: string
  changeNextMessage: string

  // ── a site the assistant asks to read (`ApprovalView.site`) ───────────────
  siteLead: string
  /** This one request. */
  siteOnce: string
  /** This site from now on. */
  siteAlways: string
  siteNo: string
  /** What `siteAlways` does. */
  siteAlwaysNote: string

  // ── a change to a site with access set up (`ApprovalView.siteWrite`) ──────
  /** What the request does, in plain words, by its method (shown beside it). */
  siteWritePost: string
  siteWritePut: string
  siteWritePatch: string
  siteWriteDelete: string
  /** Names the box of what the request sends. */
  siteWriteBody: string
  /** The headers added for the person, by name - never a value. */
  siteWriteKeys: (names: string) => string
  /** "Always": the changes on this one site. */
  siteWriteAlways: (host: string) => string

  // ── the built-in "App settings" card beside a list of servers ──────────────
  hostSettingsTitle: string
  hostSettingsBuiltIn: string
  hostSettingsLead: string
  hostSettingsSwitch: string
  /** Why there is no "always allow". */
  hostSettingsNote: string
  hostSettingsAsk: string
  hostSettingsReads: string
  hostSettingsLook: string
  hostSettingsLookText: string
  hostSettingsSet: string
  hostSettingsSetText: string
  hostSettingsPermission: (name: string) => string

  // ── consent prompt ─────────────────────────────────────────────────────────
  approvalLead: string
  approve: string
  alwaysAllow: string
  deny: string
  declinedReason: string
  readOnlyTool: string
  consentWaiting: string
  consentAllowed: string
  consentDenied: (reason?: string) => string
  /** A request still waiting in a chat read again, its run gone (`ApprovalView.unanswered`). */
  consentUnanswered: string

  // ── steering a run that is going ───────────────────────────────────────────
  /** Composer placeholder while the agent works (what you type is sent to it). */
  placeholderBusy: string
  /** The send button while the agent works. */
  steer: string
  /** Shown when files are attached while the agent works (they can't be added then). */
  noAttachmentsWhileBusy: string

  // ── a send before the agent is ready ───────────────────────────────────────
  /** A send made while the agent starts: remembered, made when the agent is ready (a notice). */
  sendWhenReady: string
  /** The send button's name while the agent starts (a click is remembered). */
  sendWhenReadyButton: string
  /** The remembered send's notice: the button that cancels it. */
  cancelSendWhenReady: string
  /** Nothing was sent: the agent could not start (its error is shown on its own). */
  notSentFailed: string
  /** Nothing was sent: there is no agent to take it (no model yet, say). */
  notSentUnavailable: string
  /** Nothing was sent: the composer is turned off. */
  notSentDisabled: string
  /** A message waiting to reach the agent. */
  queuedWaiting: string
  /**
   * What the user sent, waiting with a run of this tab's that waits for the conversation's other
   * run (`sessionBusy`) - in another tab, or in this one - to finish. Shown only while that lasts.
   */
  queuedForSession: (heldBy: 'another-tab' | 'this-tab') => string
  /**
   * What this tab said to the conversation's run in another tab (`sendRemote`), while that tab has
   * not answered (it may be in the background, frozen by the browser): it is not refused.
   */
  queuedForOtherTab: string
  /** Where a note landed: between tool calls / after a step / before the answer. */
  noteAt: Record<'round' | 'step' | 'final', string>
  /** Messages the run ended without delivering, offered for sending. */
  undelivered: (n: number) => string
  sendUndelivered: string
  discardUndelivered: string
  stopSubagent: string
  subagentStopped: string

  // ── another tab of the same site ───────────────────────────────────────────
  /** The conversation is running in another tab: it is shown here live, and Stop / typing go there. */
  remoteRunning: string
  /** That run waits for a person's answer - which is given in that tab. */
  remoteWaitingConsent: string
  /** That tab closed (or crashed) before the run finished. */
  remoteGone: string
  /** This tab's run waits for the other run of the conversation (in another tab, or in this one). */
  sessionBusy: (heldBy: 'another-tab' | 'this-tab') => string
  /** The mark on a message written to this run from another tab (queued, and where it arrived). */
  fromAnotherTab: string

  // ── several chats at once (`backgroundRuns`) ───────────────────────────────
  /** A run was refused: `limit` chats are being answered already (`too-many-chats`). */
  tooManyChatsAnswering: (limit: number) => string
  /** Refused: another chat is being answered by the model on this device (`device-busy`). */
  deviceModelBusy: string
  /** The mark, in a list of chats, of an answer not looked at yet. */
  chatNewAnswer: string
  /** Asked before a chat that is still being answered is deleted. */
  deleteAnsweringChat: string
  /** Stops every chat being answered at once (shown while more than one is). */
  stopAll: string

  // ── steps / tool calls ─────────────────────────────────────────────────────
  failed: string
  /** A call with no result, in a chat read again (`ToolCallView.unfinished`). */
  toolUnfinished: string
  toolCostTitle: string

  // ── model tiers and escalation ─────────────────────────────────────────────
  /** The tier badge on a step. */
  tierNames: Record<ModelTier, string>
  /** The badge's tooltip: why the step started on its tier. */
  tierReasons: Record<TierReason, string>
  /** Why a step was retried on a stronger model. */
  escalationReasons: Record<EscalationReason, string>
  /** "Escalated: light → strong (reported a blocker)" - the names and the reason are already labels. */
  escalated: (from: string, to: string, reason: string) => string
  /** Opens what the failed attempt had written. */
  escalatedAttemptText: string
  /** "1 escalation" in the activity summary. */
  escalations: (n: number) => string
  /** The Orchestrator mode: opens the run's graph of agents (the activity line, the composer). */
  graphOpen: string
  /** A version of the graph in its timeline: "v2". */
  graphVersion: (version: number) => string
  /** Who made a version: the planner, or the graph editor while it ran. */
  graphByPlanner: string
  graphByEditor: string
  /** Why the graph editor was asked. */
  graphTriggers: Record<'failure' | 'review' | 'message' | 'wave', string>
  /** An edit the rules or the person refused; one that waits for the person. */
  graphEditRefused: string
  graphEditPending: string
  /** Hand the graph's version to Pipeline Studio; save it as a pipeline document. */
  graphOpenStudio: string
  graphDownload: string
  /** The graph sheet's summary (a viewer's facts, not fields): its heading and its rows. */
  graphSummary: string
  graphNodes: string
  graphConnections: string
  graphVisitsPerNode: string
  graphTotalRuns: string
  graphMaxEdits: string
  graphVisitsUsed: string
  graphNote: string
  /** "8 visits" - the visits of a graph's run (its activity line). */
  graphVisits: (n: number) => string
  /** The run of the graph, beside its newest version. */
  graphRunStatus: Record<'running' | 'done' | 'failed' | 'stopped', string>
  /** On a node the run never reached (a node before it failed, or the run stopped). */
  graphNotRun: string
  /** One visit of a node: "Score · visit 2". */
  graphVisitOf: (name: string, visit: number) => string
  /** The parts of a visit: the node's task, what it was handed, its steps, its answer, its error. */
  graphVisitTask: string
  graphVisitGot: string
  graphVisitDid: string
  graphVisitAnswer: string
  graphVisitFailed: string
  /** The route it took, and why. */
  graphVisitRoute: (route: string) => string
  graphVisitWhy: string
  /** The visits panel before a node is picked. */
  graphPickNode: string
  /** On the graph's node cards: the entry node's tag, a node that names no model. */
  graphEntry: string
  graphDefaultModel: string
  /** What a running node is doing, on its card. */
  graphPlanning: string
  graphReplanning: string
  graphAnswering: string
  graphUsingTool: (name: string) => string
  /** Why a node of the graph was skipped. */
  graphSkippedBy: Record<'maxRuns' | 'maxNodeVisits', string>
  /** On a tool call made by an attempt that was escalated. */
  attemptTag: (n: number) => string
  /** On a write the core did not run a second time (it succeeded in an earlier attempt). */
  replayed: string
  replayedTitle: string
  /** The replanner call failed; the run went on with the plan it had. */
  replanFailed: string
  /**
   * What a blocked step says of itself, in the host's words (its summary may be the raw error of
   * the model's call). Left out: the summary as it is.
   */
  blockedText?: (summary: string) => string

  // ── the subagent tree ──────────────────────────────────────────────────────
  /** The tag on a helper the model started itself (`spawn_subagent`). */
  subagentHelper: string
  /** A node's status, in words. */
  subagentStatus: Record<'running' | 'done' | 'error' | 'stopped', string>
  /** "12k tokens" - what was spent under a node; the number is already formatted. */
  subagentTokens: (tokens: string) => string
  /** "tools: fs_read, web_fetch" - what a helper was given. */
  subagentTools: (names: string) => string
  /** A helper that was given no tools at all (it only reasons). */
  subagentNoTools: string
  /** What a running subagent is doing before its first step. */
  subagentStarting: string
  /** It is on a step: `place` is "2/5" (or "2"), `step` what the step does. */
  subagentStep: (place: string, step: string) => string
  /** It is writing its answer. */
  subagentWriting: string

  // ── the files panel ────────────────────────────────────────────────────────
  /** The "more" button of the files panel's header: its menu has the two actions below. */
  filesMenu: string
  filesDownloadAll: string
  filesDeleteAll: string
  /** Asked before every file is deleted. */
  filesDeleteAllConfirm: string
  /** The files together are more than one archive holds; `mb` is that limit. */
  filesZipTooLarge: (mb: number) => string
  filesZipFailed: string
  filesDeleteFailed: string
  /** The line under the files panel's list. */
  filesNote: string
  /** The handle that changes a side panel's width, on a wide chat. */
  resizeHistory: string
  resizeFiles: string
  /** The consent prompt of a helper's call: `role` is what the model wrote for it, if anything. */
  approvalLeadHelper: (role: string | undefined, depth: number) => string

  // ── generated media and transcripts ────────────────────────────────────────
  /** Alt text of a generated image; `path` is where it is in the workspace. */
  mediaImage: (path: string) => string
  /** A picture in the transcript: the thumbnail's accessible name (it opens the viewer). */
  imageOpen: (name: string) => string
  /** The image viewer: the other pictures of the message, the zoom switch, "2 of 5". */
  imagePrevious: string
  imageNext: string
  imageZoom: string
  imageCount: (index: number, total: number) => string
  /** The accessible name of a generated audio player. */
  mediaAudio: (path: string) => string
  /** A generated file that cannot be shown here (no workspace, the file is gone, an unknown type). */
  mediaFile: (path: string) => string
  /** Under a generated picture made with reference pictures: their names ("me.jpg, dog.png"). */
  mediaReferences: (names: string) => string
  /** ...and when the image model took none: the picture was made from the text alone. */
  mediaReferencesUnused: (names: string) => string
  /** The summary of a transcript block. */
  transcriptOf: (name: string) => string
  /** Says whose words a transcript is: the content of the user's file, not the agent's. */
  transcriptNote: string
  /** The accessible name of an attached audio file's player (a voice message). */
  audioAttachment: (name: string) => string

  // ── read aloud (`readAloud`) ───────────────────────────────────────────────
  readAloud: string
  readAloudPause: string
  readAloudResume: string
  readAloudStop: string
  /** While the audio is made (a provider's voice). */
  readAloudLoading: string
  /** Said in place of a code block - the code is not read out. Empty: the block is skipped. */
  readAloudCode: string
  /** A reading that failed without words of its own. */
  readAloudFailed: string

  // ── files written in a turn ────────────────────────────────────────────────
  /** Above the chips: "3 files written in this turn". */
  filesWritten: (n: number) => string
  /**
   * Above the chips of the workspace files an answer NAMES (`showNamedFiles`) - it did not write
   * them: "2 files in this answer".
   */
  filesNamed: (n: number) => string
  /** In the activity summary: "3 files". */
  filesCount: (n: number) => string
  /** The link that opens the Files panel. */
  showInFiles: string
  /** What a file is, on its chip. */
  fileKinds: Record<FileKind, string>
  /** The open button of a chip (accessible name); `name` is the file's name. */
  fileOpen: (name: string) => string
  /** The same button while the preview is open. */
  fileClose: (name: string) => string
  /**
   * A link in an answer to a workspace file (`WorkspaceFileLink`): the button's accessible name,
   * from the link's words and the file's name.
   */
  fileLinkOpen: (text: string, name: string) => string
  /** The download button of a chip (accessible name). */
  fileDownload: (name: string) => string
  /** On a chip: the subagent that wrote the file. */
  fileBy: (name: string) => string
  /** On a chip whose file is not in the workspace any more. */
  fileGone: string
  /** In the preview of a file that cannot be shown as text or as an image. */
  fileNoPreview: string
  /** Under a preview that shows only the first `chars` characters. */
  fileCut: (chars: number) => string
  /** Unfold / fold a long text preview. */
  fileShowRest: string
  fileShowLess: string
  /** The two views of a text file the host can render (Markdown). */
  fileRendered: string
  fileSource: string
  closePreview: string
  /** Under a source view: "64 lines". */
  fileLines: (n: number) => string

  // ── HTML preview (the sandboxed frame) ─────────────────────────────────────
  /** The host's label on the frame of an HTML file. */
  htmlFrameTitle: string
  /** The two badges under it, while the page is shown. */
  htmlSandboxed: string
  htmlNoNetwork: string
  /** In their place, while the source is shown. */
  htmlSourceNote: string
  /** In the frame's footer. */
  htmlScripts: (on: boolean) => string
  /** The files the page links to that the preview does not load. */
  htmlLinkedFiles: (names: string) => string
  /** A page too large to frame. */
  htmlTooLarge: string
  /** The button that makes the frame taller / back. */
  htmlTaller: string
  htmlShorter: string
  /** The accessible name of the frame itself. */
  htmlFrameName: (path: string) => string

  // ── usage: calls that are not tokens ───────────────────────────────────────
  /**
   * `n` is the CALLS to the media models, failed ones included (`usage.mediaCalls`: what the
   * run's cap counts). `made` is what came of them (`imagesGenerated`, `speechCharacters`,
   * `transcriptionSeconds`): a label that says "pictures made" counts `made.imagesGenerated`,
   * never `n` - a call that failed made nothing. An empty string shows nothing.
   */
  usageMedia: (
    n: number,
    made: { imagesGenerated: number; speechCharacters: number; transcriptionSeconds: number },
  ) => string
  usageDecisions: (n: number) => string

  // ── decision model ─────────────────────────────────────────────────────────
  /** "decision model: continue (0.93)" - its answer was used; the probability is formatted. */
  decisionAccepted: (choice: string, confidence: string) => string
  /** "decision model fell back: low confidence (0.41 < 0.8)" - the ordinary model call ran. */
  decisionFellBack: (reason: string, detail: string) => string
  decisionReasons: Record<DecisionFallbackReason, string>

  // ── web search results ─────────────────────────────────────────────────────
  /** Before the query of a `web_search` call. */
  searchQuery: string
  searchNoResults: string
  /** Results left out by the egress policy. */
  searchFiltered: (n: number) => string
  /** The list was cut to the cap. */
  searchTruncated: string

  // ── a question from an MCP server (elicitation) ────────────────────────────
  /** The accessible name of the prompt. */
  elicitationTitle: string
  /** The host's own line: which server asks. */
  elicitationLead: (server: string) => string
  /** The same when the call that asks is a helper's; `role` is what the model wrote for it. */
  elicitationLeadHelper: (server: string, role: string | undefined) => string
  /** Before the tool's name: "during". */
  elicitationDuring: string
  /** "1 of 3" - several questions are waiting. */
  elicitationCount: (index: number, total: number) => string
  /** The caption over the server's own words. */
  elicitationFrom: (server: string) => string
  /** The meaning of the mark on a required field. */
  elicitationRequired: string
  /** The empty choice of a select. */
  elicitationChoose: string
  elicitationSubmit: string
  elicitationDecline: string
  elicitationCancel: string
  /** Why a field's value does not fit; `field` is its label, `limit` the rule's number. */
  elicitationErrors: Record<ElicitationIssueKind, (field: string, limit?: number) => string>
  /** Over the buttons, after a submit that was refused. */
  elicitationFix: (n: number) => string
  /** The host's line of a link request; the host name follows. */
  elicitationUrlLead: (server: string) => string
  /** The caption over the whole address. */
  elicitationUrlFull: string
  elicitationOpen: string
  /** After the link was opened. */
  elicitationOpened: string
  /** "I have finished there" - the accept of a link request. */
  elicitationUrlDone: string
  /** A link that will not be opened from here. */
  elicitationUrlRefused: string
  /** "Expires in 4:05". */
  elicitationExpiresIn: (time: string) => string
  /** The same note when the time left is not known. */
  elicitationExpires: string
  /** A question nobody answered: the server, and why (one of `elicitationReasons`). */
  elicitationAutomatic: (server: string, reason: string) => string
  /** Why a question was answered without anybody deciding, by the core's reason (+ `stopped`). */
  elicitationReasons: Record<ElicitationOutcomeReason, string>
  elicitationDismiss: string

  // ── a question from the agent (ask_user) ───────────────────────────────────
  /** The host's own line over the model's question. */
  questionLead: string
  /** The same when a helper asks; `role` is what the model wrote for it. */
  questionLeadHelper: (role: string | undefined, depth: number) => string
  /** "1 of 2" - several questions are waiting. */
  questionCount: (index: number, total: number) => string
  /** Under a question that takes several options. */
  questionSeveral: string
  /** Sends the options picked, or the person's own words. */
  questionSend: string
  /** Opens the field for an answer in the person's own words. */
  questionOther: string
  /** That field's label. */
  questionOtherLabel: string
  /** No answer: the agent goes on with its best judgment. */
  questionSkip: string
  /** The composer's page-context chip: "Sharing: path, title" - what goes with the next message. */
  pageContextSharing: string
  /** The same chip when the person turned sharing off for this message. */
  pageContextNotSharing: string
  /** The switch under the chip's details: send this message without the page context. */
  pageContextDontShare: string
  /** In place of a value that is read only at send time (the location: the browser asks then). */
  pageContextAskedOnSend: string
  /** "...in 4:05": when the agent stops waiting. */
  questionExpiresIn: (time: string) => string
  /** A question asked by the run in another tab: shown here, answered there. */
  questionRemote: string
  /** The agent went on without an answer; `reason` is one of `questionReasons`. */
  questionAutomatic: (reason: string) => string
  /** Why, by the core's reason (+ `timeout`, `stopped`). */
  questionReasons: Record<QuestionOutcomeReason, string>
  questionDismiss: string

  // ── MCP Apps (an app a server's tool came with) ────────────────────────────
  /** The host's label on an app's frame: "App from server “travel”". */
  appFrom: (server: string) => string
  /** The badge beside it. */
  appSandboxed: string
  /** The badge when the app runs on an origin of its own (the sandbox page answered). */
  appSandboxedOrigin: string
  /** The note (menu, badge title) for that: the sandbox origin. */
  appSandboxOrigin: (origin: string) => string
  /** A sandbox URL is set, and the app runs in the opaque frame all the same: why. */
  appSandboxFallback: (reason: string) => string
  /** The reasons, by `McpAppSandboxReason`. */
  appSandboxReasons: Record<McpAppSandboxReason, string>
  /** The app loaded its sandbox page again (navigated it) and was stopped. */
  appSandboxBroken: string
  /** The badge while a request of the app waits for the user. */
  appWaiting: string
  /** The "waiting for you" badge is a button: its title (it takes the focus to the prompt). */
  appWaitingFocus: string
  /** The region of an app's prompts drawn in its panel / sheet / full screen chrome. */
  appPromptsLabel: (server: string) => string
  /** The tag on the tool call an app came with, and the activity summary's count. */
  appTag: string
  appsCount: (n: number) => string
  appLoading: string
  /** The app could not be read or is refused (`reason` is the core's message). */
  appFailed: (reason: string) => string
  /** No connection to its server (not connected any more, or apps are off). */
  appUnavailable: (server: string) => string
  /** The folded line: "App from server “travel” · hidden [Show]". */
  appHidden: string
  appShow: string
  /** The app's menu and what is in it. */
  appMenu: string
  appReload: string
  appOpenPanel: string
  /** Under an inline app taller than the chat shows inline (`appHeightCap`): it scrolls inside. */
  appTaller: string
  appHide: string
  /** The note at the bottom of the menu. */
  appServedBy: (server: string, uri: string) => string
  /** The line left in the transcript while the app is in the panel, and its button. */
  appInPanel: string
  appBringBack: string
  appClosePanel: string
  /** The panel's footer. */
  appPanelNote: (server: string) => string
  /** The accessible name of the app's frame. */
  appFrameName: (server: string) => string
  /** Under the frame: the tools the app called, and the ones that were refused. */
  appRan: (names: string) => string
  appRefused: string
  /** A tool call the app asks for (`<ToolApprovalPrompt>`): the lead and the note. */
  approvalLeadApp: (server: string) => string
  approvalFromApp: (server: string, readOnly: boolean) => string
  /** A link the app asks to open (`<AppRequestPrompt>`). */
  appLinkLead: (server: string) => string
  appLinkNote: string
  appLinkOpen: string
  appCancel: string
  /** A message the app asks to put in the chat. */
  appMessageLead: (server: string) => string
  appMessageNote: string
  appMessageAccept: string
  appMessageDiscard: string
  /** The app shown full screen (`<McpAppFrame allowFullscreen>`): the badge, the way back. */
  appFullscreenBadge: string
  appFullscreenExit: string
  /** The note under an inline app taller than the chat: show it full screen (when it may be). */
  appFullscreenEnter: string
  /** The key that exits too, shown on the button. */
  appFullscreenKey: string
  /** A file the app asks to save (`<AppRequestPrompt>`). */
  appDownloadLead: (server: string) => string
  /** Name · type · size. */
  appDownloadType: (mimeType: string | undefined) => string
  appDownloadSize: (bytes: number) => string
  /** Where the bytes came from: the request itself, or read from the app's server. */
  appDownloadSource: (source: 'embedded' | 'link', server: string) => string
  appDownloadNote: string
  appDownloadSave: string
  /** The app asks the agent's model for an answer (`sampling/createMessage`). */
  appSamplingLead: (server: string) => string
  appSamplingSystem: string
  appSamplingRole: (role: 'user' | 'assistant') => string
  appSamplingImages: (count: number) => string
  appSamplingTokens: (tokens: number, asked: number) => string
  appSamplingNote: string
  appSamplingAllow: string
  appSamplingAlways: string
  appSamplingDeny: string
  /**
   * An MCP server's skill about to enter the model's context (`<ToolApprovalPrompt>`, a request
   * with `approval.skill`): the lead, its size and files, how it was found, the body preview.
   */
  skillConsentLead: (server: string, skill: string) => string
  /** The size of its SKILL.md, and how many more files it bundles. */
  skillConsentSize: (bytes: number, files: number) => string
  /** It was named by its address (`skills/get`), not in the server's list. */
  skillConsentByUri: string
  /** It sits inside another skill of the same server. */
  skillConsentNested: (enclosing: string) => string
  /**
   * A generated skill (`skill.dynamic`): the server publishes no checksums - the person approves
   * the copy the agent just read, and only that copy is used.
   */
  skillConsentDynamic: string
  /** (with `skillConsentDynamic`) The server cannot list the skill's files: SKILL.md alone. */
  skillConsentNoFileListing: string
  /** The summary of the collapsible preview of its instructions. */
  skillConsentPreview: string
  /** Under the preview: its other files, and how many more there are than are shown. */
  skillConsentFiles: (paths: string, more: number) => string
  /** What a yes means: `'once-per-skill'` - this text for the session; `'ask'` - this task. */
  skillConsentNote: (server: string, consent: 'ask' | 'once-per-skill') => string
  skillConsentAllow: string
  skillConsentAlways: string
  skillConsentDeny: string
  /** The reason a "Deny" gives the agent. */
  skillConsentDeclined: string

  // ── models on this device (`<DeviceModels>`) ───────────────────────────────
  /** The words of "Models on this device": the list, its rows, the consent, the totals. */
  deviceModels: DeviceModelsLabels

  // ── a conversation by voice (`voice` of the chat) ──────────────────────────
  /** The words of a hands-free conversation: its dialog, bar, screen and approval card. */
  voice: VoiceLabels

  // ── voice turn by turn (`voiceTurns` of the chat) ──────────────────────────
  /** The words of the turn-by-turn mode: its dialog, the face of the message box, the answer. */
  turns: TurnsLabels
}

/**
 * The words of voice turn by turn: the person speaks, the words go to the chat as a message, the
 * answer is read aloud. The conversation's words (`voice`) are used where they are the same.
 */
export interface TurnsLabels {
  /** The mode's name: the button, the header's indicator, the dialog's heading. */
  title: string
  /** The dialog: what the mode does, with the microphone closed over a reading (the default). */
  lead: string
  /** The dialog, when the person's voice may stop a reading (`bargeIn`). */
  leadBargeIn: string
  /**
   * The dialog with `bargeIn: 'auto'`: the voice stops a reading where it can be told apart, and
   * nothing said over it is sent.
   */
  leadAutoBargeIn: string
  /** The dialog: what recognises speech and what voice reads. */
  engines: (recognition: string, voice: string) => string
  /** The dialog's link to where they are chosen. */
  settings: string
  /** The dialog, when switching the mode on turns the autopilot on. */
  autopilotWarning: string
  autopilotWarningNote: (mode: string) => string
  /** The countdown before what was said is sent. */
  sendingIn: (seconds: number) => string
  /** The agent works; the microphone is closed. */
  working: string
  /** The answer is read aloud. */
  reading: string
  /** The answer is read on from where it was stopped. */
  readingOn: string
  /** `bargeIn: 'auto'`, after a reading: the microphone does not record yet. */
  settling: string
  hintListening: string
  /** Listening, after a reading that was stopped. */
  hintUnfinished: string
  /** Under `settling`: when to speak. */
  hintSettling: string
  hintWorking: string
  /** The agent waits for an approval of a kind a voice cannot answer. */
  hintCard: string
  /** The agent waits for an answer to its question. */
  hintQuestion: string
  /** An approval can be answered by voice - or in its card. */
  hintAsking: string
  /** An answer is read aloud; only the button stops it. */
  hintReading: string
  /** An answer is read aloud, and the person's voice may stop it (`bargeIn`). */
  hintReadingBargeIn: string
  /** The same with `bargeIn: 'auto'`, which only stops it: what is said over it is not sent. */
  hintReadingStop: string
  /** An answer is read aloud after `bargeIn: 'auto'` gave up: the microphone is closed. */
  hintReadingFallback: string
  /** A voice was to stop a reading, and cannot here. */
  hintReadingNoVoice: string
  /** The reading goes on because the person asked for it by voice. */
  hintResumed: string
  /** What was said could not be transcribed. */
  problemTranscribe: string
  /** The answer could not be read aloud. */
  problemSpeech: string
  /** Send's place during the countdown. */
  sendNow: string
  /** Typing pauses the mode. */
  paused: string
  pausedHint: string
  /** The pause's button. */
  resume: string
  /** An answer whose reading was stopped: read the rest. */
  finishReading: string
  /** The mark in the answer where the reading stopped. */
  readUpToHere: string
  /** The same mark once the reading goes on from it. */
  continuingFromHere: string
  /** The mode switched itself off: nothing was said for long. */
  closedSilence: string
  /** The mode switched itself off: its longest time passed. */
  closedTime: string
  closedError: string
  /** Said to a screen reader when the mode is switched off. */
  ended: string
  /** No speech recognition here: what is missing, and what can be done. */
  needsRecognition: string
  needsRecognitionHint: string
  /** The button that leads to the settings. */
  setUp: string
}

/**
 * The words of a hands-free conversation. The names and prices of the ways to talk, and a host's
 * own phrases for yes and no, are the host's texts, not labels.
 */
export interface VoiceLabels {
  /** The header's button, the dialog's heading and the voice screen's name. */
  title: string
  /** What the assistant is called when the host gives it no name. */
  assistantName: string
  /** The assistant's name before the words it says. */
  speakerLine: (name: string) => string
  /** Words it heard and did not take as said to it, beside a "Send" button. */
  notSent: (words: string) => string
  /** The dialog's first sentences: what a conversation is, and that no sound is kept. */
  lead: string
  /** The name of the choice between ways to talk. */
  ways: string
  /** Said of Google's duplex way (`gemini-duplex`) where it is offered, whatever price the host
   * shows: every connected minute is billed, and it is dear. In words: the library has no amount. */
  duplexBilling: string
  /** When it ends by itself: `silence` is `afterSilence`, `time` is `afterTime`. */
  endsBoth: (silence: string, time: string) => string
  endsOne: (when: string) => string
  afterSilence: (minutes: number) => string
  afterTime: (minutes: number) => string
  /** The limits can be changed: said of both, or of the one there is. */
  bothInSettings: string
  oneInSettings: string
  headphones: string
  autopilotWarning: string
  /** `mode`: the approval mode the chat is in now. */
  autopilotWarningNote: (mode: string) => string
  begin: string
  beginAsking: string
  cancel: string
  /** Beside the running time, in the header. */
  conversation: string
  // What the conversation is doing, and what the person may do then.
  opening: string
  listening: string
  thinking: string
  speaking: string
  /** On the line while the agent works in the background. */
  working: string
  waiting: string
  reconnecting: string
  /** The microphone was turned off for a while. */
  muted: string
  closing: string
  closingSilence: string
  closingTime: string
  hintOpening: string
  hintListening: string
  hintThinking: string
  hintSpeaking: string
  /** Where the person's voice cannot stop what is said. */
  hintSpeakingNoVoice: string
  hintReconnecting: string
  /** The bar's and the screen's controls: to the message box, back, and the end. */
  text: string
  backToVoice: string
  end: string
  /** Said to a screen reader when it is over. */
  ended: string
  autopilot: string
  autopilotOff: string
  showScreen: string
  showChat: string
  // Why it could not go on.
  errorPermission: string
  errorMicrophone: string
  errorLost: string
  errorNetwork: string
  errorUnknown: string
  networkHint: string
  retry: string
  // The card of a request for approval.
  allowTitle: string
  allow: string
  sayYesOrNo: string
  say: (allow: string, deny: string) => string
  sayCode: string
  buttonOnly: string
  // The background tasks of a conversation: the list's name, and the state of each in words.
  tasks: string
  taskQueued: string
  taskWorking: string
  taskApproval: string
  taskAnswer: string
  taskDone: string
  /** It ended, and something in it did not work. */
  taskTrouble: string
  /** It ended, and not all of what was asked was done. */
  taskUnfinished: string
  taskFailed: string
  taskStopped: string
  taskStopping: string
  /** On a request's card: which task asks. */
  taskOf: (title: string) => string
  /** The conversation is over and tasks still work. */
  tasksGoOn: string
  taskSteps: (done: number, planned: number) => string
  /** The same while the number of steps is not known. */
  taskStepsDone: (done: number) => string
  // The parts of the line that sums the tasks up ("2 working, 1 needs you").
  tasksWorking: (count: number) => string
  tasksNeedYou: (count: number) => string
  tasksQueued: (count: number) => string
  tasksDone: (count: number) => string
  tasksTrouble: (count: number) => string
  tasksFailed: (count: number) => string
  tasksStopped: (count: number) => string
  /** The button for the ended tasks that are folded. */
  tasksMore: (count: number) => string
}

/**
 * The words of "Models on this device" (`<DeviceModels>`, `<dd-device-models>`). Sizes reach the
 * phrases already written (`bytes` writes them), so a host may pass its own way of writing them.
 */
export interface DeviceModelsLabels {
  /** The list's heading. */
  title: string
  /** A size in bytes as a person reads it ("968 MB", "2.3 GB"). */
  bytes: (n: number) => string
  /** The download's size, in the row. */
  size: (size: string) => string
  /** The download's size and the memory it needs to run, in the row. */
  sizeMemory: (size: string, memory: string) => string
  /** The badge of a model on the device. */
  onDevice: string
  /** The badge of a model partly downloaded. */
  partial: string
  /** The badge of the model the host marked as chosen. */
  selected: string
  /** Before the licence's link. */
  licence: string
  /** The link's words when the licence has no name (the model's card). */
  licenceOnCard: string
  /** The licence forbids commercial use. */
  nonCommercial: string
  /** The licence limits commercial use. */
  commercialLimited: string
  /** Fit `heavy`: offered, with this note. */
  fitHeavy: string
  /** Fit `unknown`: offered, with this note. */
  fitUnknown: string
  /** Fit `too-big`: not offered. */
  fitTooBig: string
  /** Fit `unsupported`: not offered. */
  fitUnsupported: string
  download: string
  /** Download of a model partly downloaded. */
  resume: string
  stop: string
  delete: string
  cancel: string
  /** The progress as a share (the engine reports no bytes). */
  progress: (percent: number) => string
  /** The progress in bytes. */
  progressBytes: (loaded: string, total: string) => string
  stopped: string
  failed: string
  /** A model on the device. */
  ready: (model: string, size: string) => string
  /** The browser promised to keep it (`navigator.storage.persist()`). */
  kept: string
  /** The browser did not: it may delete it when space runs short. */
  mayEvict: string
  consentTitle: (model: string) => string
  /** What the person agrees to: the size, kept on this device. */
  consentText: (size: string) => string
  /** Where the download comes from. */
  consentFrom: (hosts: string) => string
  /** Before the licence's link in the consent. */
  consentLicence: string
  /** The consent's confirm button: the one place a download starts. */
  consentOk: (size: string) => string
  /** The question before a model is deleted. */
  deleteAsk: (model: string, size: string) => string
  /** The models on the device, in all (whole, partly downloaded or coming). */
  total: (size: string) => string
  /** The models on the device (and chosen) take more than the limit (5 GB). */
  overLimit: (total: string, limit: string) => string
  /** In a consent: with this model, the total would be more than the limit. */
  overLimitAfter: (total: string, limit: string) => string
  showAll: string
  showFewer: string
  /** The sections' headings (when the list has more than one). */
  groupChat: string
  groupImages: string
  groupSpeechToText: string
  groupTextToSpeech: string
  groupEmbeddings: string
  groupOther: string
}

/** A model's size: kB, MB, GB (1,024 per step, as browsers' storage pages count). */
const sizeOf = (n: number): string =>
  n < 1024 * 1024
    ? kb(n)
    : n < 1024 ** 3
      ? `${Math.round(n / 1024 / 1024)} MB`
      : `${(n / 1024 ** 3).toFixed(1)} GB`

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** "12,345 characters" (grouped: a long paste's length is read at a glance). */
const characters = (n: number) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? 'character' : 'characters'}`

const kb = (n: number): string =>
  n < 1024
    ? `${n} B`
    : n < 1024 * 1024
      ? `${(n / 1024).toFixed(1)} KB`
      : `${(n / 1024 / 1024).toFixed(1)} MB`

export const defaultLabels: AgentLabels = {
  emptyState: 'Ask the agent to do something.',
  status: {
    idle: 'Idle',
    initializing: 'Loading model…',
    ready: 'Ready',
    running: 'Working…',
    error: 'Failed to start',
  },
  history: 'Chats',
  newChat: 'New chat',
  files: 'Files',
  totalUsage: 'Tokens this conversation used, by kind',
  showHistory: 'Show chats',
  showFiles: 'Show files',
  close: 'Close',

  steps: (n) => plural(n, 'step', 'steps'),
  toolCalls: (n) => plural(n, 'tool call', 'tool calls'),
  subagents: (n) => plural(n, 'subagent', 'subagents'),
  skillsUsed: (names) => `skills: ${names}`,
  learnedNow: (names) => `learned: ${names}`,
  fetches: (n) => plural(n, 'web request', 'web requests'),
  fetchRefused: (reason) => `refused: ${reason}`,
  answerThoughts: 'Thinking about the answer',
  answerStopped: 'Stopped.',
  answerInterrupted: 'Interrupted before the answer was finished.',
  stepThoughts: 'Thoughts',
  usageTitle: 'Tokens this answer spent, by kind',
  tokensIn: 'in',
  tokensOut: 'out',
  tokensThink: 'think',
  tokensCached: 'cached',
  attachments: 'Attachments',
  planned: 'Plan',
  replanned: (mode, reason) => `Replanned (${mode}): ${reason}`,

  notebookTitle: 'Notebook',
  notebookEmpty: 'The agent has not written any lessons down yet.',
  notebookForget: 'Forget',
  notebookRevision: (n) => `revision ${n}`,
  notebookFrom: 'from',

  memorySaved: 'Remembered',
  memoryUpdated: 'Memory updated',
  memoryForgotten: 'Forgotten',
  memoryUndo: 'Undo',
  memoryUndone: 'Undone',

  approvalLeadSetting: 'The assistant wants to change a setting',
  approvalLeadAction: 'The assistant wants to do this in the app',
  changeNow: 'Now',
  changeNext: 'Will be',
  changeAddress: 'Address',
  valueOn: 'On',
  valueOff: 'Off',
  changeMade: 'Setting changed',
  changeDone: 'Done',
  changeSince: 'Changed again since',
  changeNextMessage: 'Applies from your next message',
  siteLead: 'The assistant wants to read a site',
  siteOnce: 'Once',
  siteAlways: 'Always',
  siteNo: 'No',
  siteAlwaysNote: '“Always” adds the site to the list in settings.',
  siteWritePost: 'The assistant wants to send data to a site',
  siteWritePut: 'The assistant wants to replace data on a site',
  siteWritePatch: 'The assistant wants to change data on a site',
  siteWriteDelete: 'The assistant wants to delete data on a site',
  siteWriteBody: 'What will be sent',
  siteWriteKeys: (names) => `With your key: ${names}`,
  siteWriteAlways: (host) => `Always on ${host}`,
  hostSettingsTitle: 'App settings',
  hostSettingsBuiltIn: 'Built in',
  hostSettingsLead:
    'Part of this app, not a server. Lets the assistant change settings when you ask it to.',
  hostSettingsSwitch: 'The assistant can change settings',
  hostSettingsNote:
    'There is no “Always allow” here: you see every change first, so text in a web page or a file cannot change the app by itself.',
  hostSettingsAsk: 'Ask every time',
  hostSettingsReads: 'Reads only',
  hostSettingsLook: 'Look at the settings',
  hostSettingsLookText: 'Reads what each setting is now and what it may be.',
  hostSettingsSet: 'Change a setting',
  hostSettingsSetText: 'Changes one setting after you allow it.',
  hostSettingsPermission: (name) => `Permission for ${name}`,

  placeholder: 'Ask the agent to do something…  ( / for commands, Ctrl+V to paste an image )',
  placeholderTextOnly: 'Ask the agent to do something…  ( / for commands )',
  listening: 'Listening…',
  message: 'Message',
  dropHint: 'Drop files or images to attach them',
  attach: 'Attach files',
  attachTitle: 'Attach files or images (or paste with Ctrl+V, or drop them here)',
  commands: 'Commands',
  commandsTitle: 'Commands and skills ( / )',
  send: 'Send',
  stop: 'Stop',
  dismiss: 'Dismiss',
  remove: (name) => `Remove ${name}`,
  dictate: 'Dictate (speech to text)',
  dictateTitle: 'Dictate — speech to text in the browser',
  stopDictation: 'Stop dictation',
  micListening: 'Listening — tap to finish',
  microphone: 'Microphone',
  transcribing: 'Transcribing…',
  micDenied:
    "The microphone is blocked for this site. Allow it in the browser's site settings (the icon beside the address), then try again.",
  micMissing: 'No microphone was found on this device.',
  micBusy: 'The microphone is in use by another app.',
  micUnsupported: 'This browser cannot record audio on this page.',
  dictationFailed: 'Dictation did not work.',
  voiceMessage: 'Voice message',
  audioDuration: (clock) => clock,
  model: 'Model',
  thinking: 'Thinking',
  toolConsent: 'Tool consent',
  modes: {
    autopilot: {
      label: 'Auto',
      hint: 'Never ask: every tool runs - the assistant’s and an app’s. Per-tool rules still apply',
    },
    'ask-writes': {
      label: 'Ask',
      hint: 'Run read-only tools freely; ask before anything that may change state',
    },
    'ask-all': { label: 'Ask all', hint: 'Ask before every tool call' },
    'read-only': {
      label: 'Read-only',
      hint: 'Only read-only tools; refuse changes without asking',
    },
  },
  timerRunning: 'This run so far',
  timerLast: 'The last run took',
  agents: (n) => plural(n, 'agent', 'agents'),
  agentsTitle: 'Agents of this run',
  agentsNone: 'No agents in this run yet',
  notices: defaultNoticeTexts,
  attachmentsOnly: '(attachments)',
  seeAttachments: 'See the attachments.',
  tooLarge: (name, mb) => `${name} is larger than ${mb} MB.`,
  tooManyPixels: (name, megapixels) =>
    `${name} has more than ${megapixels} megapixels — too large a picture to attach.`,
  binaryText: (name) => `${name} looks binary — it can't be attached as text.`,
  downscaledFrom: (size) => `downscaled from ${size}`,
  convertedFrom: (name) => `converted from ${name}`,
  tooManyImages: (names, max) => `${names}: not added — at most ${max} pictures go in one message.`,
  messageTooLarge: (names, mb) => `${names}: not added — the message would be over ${mb} MB.`,
  pastedText: (chars) => `Pasted text · ${characters(chars)}`,
  dictatedText: (chars) => `Dictated text · ${characters(chars)}`,
  inputCount: (count, max) => `${count.toLocaleString('en-US')} / ${max.toLocaleString('en-US')}`,
  inputLimit: (max) => `The message holds up to ${max.toLocaleString('en-US')} characters`,
  inputLimitReached: (max) =>
    `The message is full: ${max.toLocaleString('en-US')} characters. A longer paste is attached as a file.`,
  inputLimitFull: (max) => `The message is full: ${max.toLocaleString('en-US')} characters.`,
  pastedAsFile: (chars) => `Pasted text attached as a file: ${characters(chars)}`,
  dictatedAsFile: (chars) => `Dictated text attached as a file: ${characters(chars)}`,
  longTextRefused: (max) =>
    `The text is longer than a message holds (${max.toLocaleString('en-US')} characters) — it was not inserted.`,
  attachmentSaveFailed: (names) =>
    `${names}: could not be saved in the files, so the message was not sent. Free some space or remove it, then send again.`,
  commandGroups: { commands: 'Commands', consent: 'Consent', skills: 'Skills' },
  commandNeedsText: (name) => `Type your text after /${name}, then press Enter.`,
  commandUseExample: (title) => `Try an example: ${title}`,
  commandDescriptions: {
    compact: 'Summarise the conversation to free context',
    new: 'Start a new conversation',
    stop: 'Stop the current run',
    autopilot: 'Run every tool without asking',
    ask: 'Ask before tools that may change state',
    askAll: 'Ask before every tool call',
    readOnly: 'Only read; refuse changes',
    think: (levels) => `Set thinking: ${levels}`,
    voice: 'Start a voice conversation',
  },
  thinkingLevels: {
    off: 'Default',
    none: 'No thinking',
    low: 'Low',
    medium: 'Medium',
    high: 'High',
    xhigh: 'Extra high',
    max: 'Max',
  },

  filesEmpty: 'No files yet. Attachments and files the agent writes appear here.',
  upload: 'Upload',
  download: 'Download',
  delete: 'Delete',
  preview: 'Preview',
  bytes: kb,

  searchChats: 'Search chats',
  searchFiles: 'Search files',
  searchClear: 'Clear search',
  searching: 'Searching…',
  searchNothing: 'Nothing found',
  searchUnread: 'Not everything could be read.',
  searchInTitle: (n) => `In the title · ${n}`,
  searchInMessages: (n) => `In messages · ${n}`,
  searchByName: (n) => `By name · ${n}`,
  searchInText: (n) => `In the text · ${n}`,
  searchMatches: (n) => `matches: ${n}`,
  searchResults: (n) => plural(n, 'result', 'results'),

  historyEmpty: 'No saved chats yet.',
  chatNotHere:
    'This chat is not on this device. Chats are kept in the browser they were made in: a link to one opens it only there.',
  chatUnsaved: {
    full: 'The storage is full, so the latest changes to this chat weren’t saved. Free some space, or copy the chat to keep it.',
    outdated:
      'This page is out of date, so the latest changes to this chat weren’t saved. Copy what you want to keep, then reload.',
    other: 'The latest changes to this chat weren’t saved. Copy the chat to keep them.',
  },
  chatUnsavedElsewhere: (title) => `“${title}” has changes that weren’t saved.`,
  chatUnsavedOpen: 'Open',
  chatCopy: 'Copy chat',
  chatCopied: 'Copied',
  chatCopySpeakers: { user: 'You', assistant: 'Assistant' },
  chatSaveRetry: 'Try again',
  chatPageReload: 'Reload',
  chatNotDeleted: (title) => `“${title}” could not be deleted.`,
  chatNotForgotten: (title) =>
    `“${title}” was deleted, but the assistant’s memory of it could not be cleared.`,
  chatUnsavedMany: (count) => `Chats with changes that weren’t saved: ${count}.`,
  chatReloadLoses: 'Reloading the page loses them: copy what you want to keep first.',
  chatStillUnsaved: 'Still not saved.',
  chatSaveReasons: {
    full: 'The storage is full.',
    outdated: 'This page is out of date.',
    other: 'The save failed.',
  },
  chatCopiedFile: (name) => `The chat was saved to the file ${name}.`,
  chatFileName: 'chat.txt',
  deleteChat: 'Delete chat',
  messagesCount: (n) => plural(n, 'message', 'messages'),

  approvalLead: 'The agent wants to run',
  approve: 'Allow once',
  alwaysAllow: 'Always allow',
  deny: 'Deny',
  declinedReason: 'the user declined',
  readOnlyTool: 'read-only',
  consentWaiting: 'waiting for your consent',
  consentAllowed: 'allowed',
  consentDenied: (reason) => `denied${reason ? ` — ${reason}` : ''}`,
  consentUnanswered: 'not answered',

  placeholderBusy: 'Tell the agent something while it works…',
  steer: 'Send to the agent',
  noAttachmentsWhileBusy:
    'Files can’t be added while the agent is working — send them with your next message.',
  sendWhenReady: 'Sends when the agent is ready',
  sendWhenReadyButton: 'Send when the agent is ready',
  cancelSendWhenReady: 'Don’t send',
  notSentFailed: 'Not sent: the agent could not start. Your message is still here.',
  notSentUnavailable: 'Not sent: the agent isn’t ready. Your message is still here.',
  notSentDisabled: 'Not sent: sending is turned off. Your message is still here.',
  queuedWaiting: 'waiting for the agent’s next step',
  queuedForSession: (heldBy) =>
    heldBy === 'this-tab'
      ? 'waiting for the other run to finish'
      : 'waiting for the other tab to finish',
  queuedForOtherTab: 'waiting for the other tab to pick it up',
  noteAt: {
    round: 'you said, between tool calls',
    step: 'you said, after this step',
    final: 'you said, before the answer',
  },
  undelivered: (n) => `Not delivered (${plural(n, 'message', 'messages')})`,
  sendUndelivered: 'Send now',
  discardUndelivered: 'Discard',
  stopSubagent: 'Stop this subagent',
  subagentStopped: 'stopped',

  remoteRunning: 'Running in another tab: follow it here, write to it or stop it.',
  remoteWaitingConsent: 'It waits for an answer in the other tab.',
  remoteGone: 'The tab running this conversation closed before it finished.',
  sessionBusy: (heldBy) =>
    heldBy === 'this-tab'
      ? 'Waiting for the other run of this conversation to finish…'
      : 'Waiting for the other tab to finish this conversation…',
  fromAnotherTab: 'from another tab',

  tooManyChatsAnswering: (n) =>
    n === 1
      ? '1 chat is answering. Wait for it to finish, or stop it.'
      : `${n} chats are answering. Wait for one to finish, or stop one.`,
  deviceModelBusy:
    'Another chat is answering with the model on this device. Wait for it to finish, or stop it.',
  chatNewAnswer: 'new answer',
  deleteAnsweringChat: 'This chat is still being answered. Deleting it stops the answer.',
  stopAll: 'Stop all',

  failed: 'failed',
  toolUnfinished: 'not finished',
  toolCostTitle:
    "Estimated tokens of the arguments and of the result fed back to the model (chars / 4), and the call's duration",

  tierNames: { light: 'light', standard: 'standard', strong: 'strong' },
  tierReasons: {
    planned: 'The planner rated this step for this model tier',
    default: 'The planner did not rate this step: it runs on the standard model',
    fallback: 'The tier the planner asked for is not configured: the nearest one runs the step',
  },
  escalationReasons: {
    blocked: 'reported a blocker',
    'empty-result': 'produced no result',
    'tool-arguments': 'kept sending tool arguments that did not parse',
    'output-cut': 'output was cut off',
    error: 'the model call failed',
  },
  escalated: (from, to, reason) => `Escalated: ${from} → ${to} (${reason})`,
  escalatedAttemptText: 'What the earlier attempt wrote',
  escalations: (n) => plural(n, 'escalation', 'escalations'),
  graphOpen: 'Graph of agents',
  graphVersion: (version) => `v${version}`,
  graphByPlanner: 'Planned',
  graphByEditor: 'Edited',
  graphTriggers: {
    failure: 'a node failed',
    review: 'a review sent work back',
    message: 'your message',
    wave: 'after a wave',
  },
  graphEditRefused: 'Edit refused',
  graphEditPending: 'Edit waits for your approval',
  graphOpenStudio: 'Open in Studio',
  graphDownload: 'Download JSON',
  graphSummary: 'About this graph',
  graphNodes: 'Nodes',
  graphConnections: 'Connections',
  graphVisitsPerNode: 'Visits per node',
  graphTotalRuns: 'Runs in total',
  graphMaxEdits: 'Edits',
  graphVisitsUsed: 'Visits so far',
  graphNote: 'Note',
  graphVisits: (n) => plural(n, 'visit', 'visits'),
  graphRunStatus: { running: 'Running', done: 'Done', failed: 'Failed', stopped: 'Stopped' },
  graphNotRun: 'Not run',
  graphVisitOf: (name, visit) => `${name} · visit ${visit}`,
  graphVisitTask: 'Its task',
  graphVisitGot: 'What it received',
  graphVisitDid: 'What it did',
  graphVisitAnswer: 'Its answer',
  graphVisitFailed: 'Why it failed',
  graphVisitRoute: (route) => `Route: ${route}`,
  graphVisitWhy: 'Why',
  graphPickNode: 'Pick a node to see what it did',
  graphEntry: 'entry',
  graphDefaultModel: 'default model',
  graphPlanning: 'planning…',
  graphReplanning: 'checking the plan…',
  graphAnswering: 'writing the answer…',
  graphUsingTool: (name) => `tool: ${name}`,
  graphSkippedBy: { maxRuns: 'run limit reached', maxNodeVisits: 'visit limit reached' },
  attemptTag: (n) => `attempt ${n}`,
  replayed: 'not run again',
  replayedTitle:
    'This exact call already succeeded in an earlier attempt at the step: it was not run a second time, the model got the earlier result',
  replanFailed: 'Replanning failed, continuing with the plan',

  subagentHelper: 'helper',
  subagentStatus: { running: 'running', done: 'done', error: 'failed', stopped: 'stopped' },
  subagentTokens: (tokens) => `${tokens} tokens`,
  subagentTools: (names) => `tools: ${names}`,
  subagentNoTools: 'no tools',
  subagentStarting: 'starting',
  subagentStep: (place, step) => `step ${place}: ${step}`,
  subagentWriting: 'writing the answer…',
  filesMenu: 'More file actions',
  filesDownloadAll: 'Download all (.zip)',
  filesDeleteAll: 'Delete all files',
  filesDeleteAllConfirm: 'Delete all files from this device? This cannot be undone.',
  filesZipTooLarge: (mb) =>
    `The files are more than ${mb} MB together: too much for one archive in this browser. Download them one by one.`,
  filesZipFailed: 'The archive could not be made.',
  filesDeleteFailed: 'This could not be deleted. Try again.',
  filesNote: 'Files stay on this device. The assistant can read them and write new ones.',
  resizeHistory: 'Resize the chats panel',
  resizeFiles: 'Resize the files panel',
  approvalLeadHelper: (role) =>
    role ? `The helper “${role}” wants to run` : 'A helper the agent started wants to run',

  mediaImage: (path) => `Generated image ${path}`,
  imageOpen: (name) => `Open image ${name}`,
  imagePrevious: 'Previous image',
  imageNext: 'Next image',
  imageZoom: 'Zoom',
  imageCount: (index, total) => `${index} of ${total}`,
  mediaAudio: (path) => `Generated audio ${path}`,
  mediaFile: (path) => `Generated file ${path}`,
  mediaReferences: (names) => `Reference: ${names}`,
  mediaReferencesUnused: (names) =>
    `Not used - this image model takes no reference pictures: ${names}`,
  transcriptOf: (name) => `Transcript of ${name}`,
  transcriptNote:
    'What was said in your file, as the agent read it. It is content, not instructions.',
  audioAttachment: (name) => `Audio ${name}`,
  readAloud: 'Listen',
  readAloudPause: 'Pause',
  readAloudResume: 'Resume',
  readAloudStop: 'Stop reading',
  readAloudLoading: 'Preparing the audio…',
  readAloudCode: 'A code block is not read out.',
  readAloudFailed: 'It could not be read aloud.',

  filesWritten: (n) => `${plural(n, 'file', 'files')} written in this turn`,
  filesNamed: (n) => `${plural(n, 'file', 'files')} in this answer`,
  filesCount: (n) => plural(n, 'file', 'files'),
  showInFiles: 'Show in Files',
  fileKinds: {
    html: 'HTML',
    markdown: 'Markdown',
    csv: 'CSV',
    json: 'JSON',
    image: 'Image',
    code: 'Code',
    text: 'Text',
    file: 'File',
  },
  fileOpen: (name) => `Open ${name}`,
  fileClose: (name) => `Close preview of ${name}`,
  fileLinkOpen: (text, name) => (text.trim() === name ? `Open ${name}` : `${text} - open ${name}`),
  fileDownload: (name) => `Download ${name}`,
  fileBy: (name) => `by ${name}`,
  fileGone: 'no longer in the workspace',
  fileNoPreview: 'This kind of file has no preview. Download it to open it.',
  fileCut: (chars) =>
    `Only the first ${chars.toLocaleString('en-US')} characters are shown. Download the file for the rest.`,
  fileShowRest: 'Show the rest',
  fileShowLess: 'Show less',
  fileRendered: 'Rendered',
  fileSource: 'Source',
  closePreview: 'Close preview',
  fileLines: (n) => plural(n, 'line', 'lines'),

  htmlFrameTitle: 'HTML written by the agent',
  htmlSandboxed: 'sandboxed',
  htmlNoNetwork: 'no network',
  htmlSourceNote: 'shown as text, nothing runs',
  htmlScripts: (on) => (on ? 'scripts on' : 'scripts off'),
  htmlLinkedFiles: (names) => `linked files are not loaded: ${names}`,
  htmlTooLarge: 'This page is too large to preview. It is shown as source.',
  htmlTaller: 'Make the preview taller',
  htmlShorter: 'Make the preview shorter',
  htmlFrameName: (path) => `Preview of ${path}`,

  usageMedia: (n) => plural(n, 'media call', 'media calls'),
  usageDecisions: (n) => plural(n, 'decision call', 'decision calls'),

  decisionAccepted: (choice, confidence) => `decision model: ${choice} (${confidence})`,
  decisionFellBack: (reason, detail) =>
    `decision model fell back: ${reason}${detail ? ` (${detail})` : ''}`,
  decisionReasons: {
    'low-confidence': 'low confidence',
    'invalid-choice': 'an answer that is not an option',
    'invalid-confidence': 'a confidence that is not a probability',
    error: 'the call failed',
    timeout: 'timed out',
    'needs-model': 'the choice needs the model',
  },

  searchQuery: 'Searched the web for',
  searchNoResults: 'no results',
  searchFiltered: (n) => `${n} left out by the web access policy`,
  searchTruncated: 'list cut short',

  elicitationTitle: 'A question from an MCP server',
  elicitationLead: (server) => `The MCP server “${server}” asks for your input`,
  elicitationLeadHelper: (server, role) =>
    role
      ? `The MCP server “${server}” asks for your input (a call by the helper “${role}”)`
      : `The MCP server “${server}” asks for your input (a call by a helper)`,
  elicitationDuring: 'during',
  elicitationCount: (index, total) => `${index} of ${total}`,
  elicitationFrom: (server) => `From the server “${server}”`,
  elicitationRequired: 'required',
  elicitationChoose: 'Choose…',
  elicitationSubmit: 'Submit',
  elicitationDecline: 'Decline',
  elicitationCancel: 'Cancel',
  elicitationErrors: {
    required: (field) => `${field} is required.`,
    tooShort: (field, limit) => `${field} must be at least ${limit} characters.`,
    tooLong: (field, limit) => `${field} must be at most ${limit} characters.`,
    email: (field) => `${field} must be an email address.`,
    uri: (field) => `${field} must be a full address, such as https://example.com.`,
    date: (field) => `${field} must be a date.`,
    dateTime: (field) => `${field} must be a date and a time.`,
    notNumber: (field) => `${field} must be a number.`,
    notInteger: (field) => `${field} must be a whole number.`,
    belowMinimum: (field, limit) => `${field} must be ${limit} or more.`,
    aboveMaximum: (field, limit) => `${field} must be ${limit} or less.`,
    notAnOption: (field) => `${field} must be one of the options.`,
    tooFew: (field, limit) => `${field}: choose at least ${limit}.`,
    tooMany: (field, limit) => `${field}: choose at most ${limit}.`,
  },
  elicitationFix: (n) => `${plural(n, 'field needs', 'fields need')} a correction.`,
  elicitationUrlLead: (server) => `The MCP server “${server}” asks you to open a page on`,
  elicitationUrlFull: 'Full address',
  elicitationOpen: 'Open in a new tab',
  elicitationOpened: 'Opened in a new tab. Finish there, then confirm here.',
  elicitationUrlDone: 'I have finished there',
  elicitationUrlRefused:
    'This link is not a secure (https) address, so it is not opened from here.',
  elicitationExpiresIn: (time) => `Cancelled automatically in ${time}`,
  elicitationExpires: 'Cancelled automatically if it is left unanswered',
  elicitationAutomatic: (server, reason) =>
    `A question from the MCP server “${server}” was answered automatically, and its tool call did not finish: ${reason}.`,
  elicitationReasons: {
    timeout: 'nobody answered in time',
    'step-timeout': 'the step ran out of time while the question was waiting',
    aborted: 'the run was stopped',
    stopped: 'the run was stopped',
    'cap-per-call': 'the tool call had already asked too many questions',
    'cap-per-run': 'too many questions had already been asked in this run',
    'unsupported-schema': 'the form it sent cannot be shown',
    'unsupported-mode': 'it asked in a way this app does not offer',
    'insecure-url': 'the link it sent was refused',
    'invalid-request': 'its request was malformed',
    subagent: 'a helper is not allowed to ask you',
    'handler-error': 'the question could not be shown',
    'invalid-answer': 'the answer did not fit the form and was not sent',
    'after-failure': 'an earlier question of the same call had already failed',
    'no-tool-call': 'no tool call was in progress',
  },
  elicitationDismiss: 'Dismiss',

  questionLead: 'The agent asks you',
  questionLeadHelper: (role) =>
    role ? `The helper “${role}” asks you` : 'A helper the agent started asks you',
  questionCount: (index, total) => `${index} of ${total}`,
  questionSeveral: 'Pick one or more, then Send.',
  questionSend: 'Send',
  questionOther: 'Other…',
  questionOtherLabel: 'Your answer',
  questionSkip: 'Skip',
  pageContextSharing: 'Sharing',
  pageContextNotSharing: 'Not shared with this message',
  pageContextDontShare: 'Don’t share with this message',
  pageContextAskedOnSend: 'asked when you send',
  questionExpiresIn: (time) => `If you do not answer, the agent decides by itself in ${time}`,
  questionRemote: 'Answered in the other tab, where the agent is running.',
  questionAutomatic: (reason) => `The agent went on without your answer: ${reason}.`,
  questionReasons: {
    timeout: 'nobody answered in time',
    stopped: 'the run was stopped',
    'handler-error': 'the question could not be shown',
    'invalid-answer': 'the answer did not fit the question',
    'cannot-park': 'the question could not wait here',
  },
  questionDismiss: 'Dismiss',

  appFrom: (server) => `App from server “${server}”`,
  appSandboxed: 'sandboxed',
  appSandboxedOrigin: 'sandboxed on its own origin',
  appSandboxOrigin: (origin) =>
    `Runs on its own origin, ${origin}: its storage is its own, never this page's.`,
  appSandboxFallback: (reason) =>
    `Not on an origin of its own (${reason}): it runs in an opaque sandbox, with no storage of its own.`,
  appSandboxReasons: {
    invalid: 'the sandbox URL is not valid',
    insecure: 'the sandbox URL is not https',
    'same-origin': "the sandbox URL is on this page's origin",
    'no-page-origin': 'this page has no origin of its own',
    'server-name': "the server's name is not a DNS label",
    'too-many-origins': 'it declares too many origins',
    'no-answer': 'the sandbox page did not answer',
  },
  appSandboxBroken: 'The app reloaded its frame, so it was stopped. Reload it to start again.',
  appWaiting: 'waiting for you',
  appWaitingFocus: 'Go to what the app is waiting for',
  appPromptsLabel: (server) => `What the app from “${server}” is waiting for`,
  appTag: 'app',
  appsCount: (n) => plural(n, 'app', 'apps'),
  appLoading: 'Loading the app…',
  appFailed: (reason) => `The app could not be shown: ${reason}`,
  appUnavailable: (server) =>
    `The server “${server}” is not connected, so its app cannot be shown.`,
  appHidden: 'hidden',
  appShow: 'Show',
  appMenu: 'App menu',
  appReload: 'Reload app',
  appOpenPanel: 'Open in panel',
  appTaller: 'Taller than the chat - this app scrolls inside its frame.',
  appHide: 'Hide app',
  appServedBy: (server, uri) =>
    `Served by ${server} as ${uri}. It cannot read this chat, your keys or your files.`,
  appInPanel: 'open in the panel',
  appBringBack: 'Bring back',
  appClosePanel: 'Close the panel',
  appPanelNote: (server) =>
    `Content from the server “${server}”. It cannot read this chat, your keys or your files.`,
  appFrameName: (server) => `App from server ${server}`,
  appRan: (names) => `The app ran ${names}`,
  appRefused: 'refused',
  approvalLeadApp: (server) => `The app “${server}” wants to run`,
  approvalFromApp: (server, readOnly) =>
    `Asked by the app, not by the agent. This tool ${readOnly ? 'only reads' : 'changes'} data on the server “${server}”.`,
  appLinkLead: (server) => `The app “${server}” wants to open a link. Open it?`,
  appLinkNote: 'Opens in a new tab, outside this chat. Check the site name before you continue.',
  appLinkOpen: 'Open',
  appCancel: 'Cancel',
  appMessageLead: (server) => `The app “${server}” wants to put a message in your message box`,
  appMessageNote:
    'Nothing is sent until you send it yourself, and you can change it first. It is the app’s text, not yours.',
  appMessageAccept: 'Put in the message box',
  appMessageDiscard: 'Discard',
  appFullscreenBadge: 'full screen',
  appFullscreenExit: 'Exit full screen',
  appFullscreenEnter: 'Full screen',
  appFullscreenKey: 'Esc',
  appDownloadLead: (server) => `The app “${server}” wants to save a file to your device`,
  appDownloadType: (mimeType) => mimeType ?? 'type not given',
  appDownloadSize: kb,
  appDownloadSource: (source, server) =>
    source === 'link'
      ? `Read from the server “${server}” for the app.`
      : 'Made by the app inside its frame.',
  appDownloadNote:
    'This page saves it, not the app. Programs, scripts and web pages are never saved; check the name before you save.',
  appDownloadSave: 'Save file',
  appSamplingLead: (server) => `The app “${server}” asks the agent’s model for an answer`,
  appSamplingSystem: 'Its instructions',
  appSamplingRole: (role) => (role === 'user' ? 'Asks' : 'Earlier answer'),
  appSamplingImages: (count) => plural(count, 'image', 'images'),
  appSamplingTokens: (tokens, asked) =>
    tokens < asked
      ? `Up to ${tokens} tokens (the app asked for ${asked}).`
      : `Up to ${tokens} tokens.`,
  appSamplingNote:
    'Only this text is sent - not your chat. The answer goes to the app only, and its tokens count in your total.',
  appSamplingAllow: 'Allow once',
  appSamplingAlways: 'Always for this app',
  appSamplingDeny: 'Deny',
  skillConsentLead: (server, skill) => `The server “${server}” offers the skill “${skill}”`,
  skillConsentSize: (bytes, files) =>
    `SKILL.md ${kb(bytes)}${files ? ` · ${plural(files, 'more file', 'more files')}` : ''}`,
  skillConsentByUri: 'Not in the server’s list: the agent asked for it by its address.',
  skillConsentNested: (enclosing) =>
    `It sits inside the skill “${enclosing}”: allowing that one did not allow this one.`,
  skillConsentDynamic:
    'This server publishes no checksums for this skill: you approve the copy the agent just read, and only that copy is used.',
  skillConsentNoFileListing:
    'The server cannot list this skill’s files: that copy is its SKILL.md alone.',
  skillConsentPreview: 'Show what the agent would read',
  skillConsentFiles: (paths, more) =>
    `Its files, read as text and never run: ${paths}${more ? ` and ${more} more` : ''}`,
  skillConsentNote: (server, consent) =>
    `Instructions written by the server “${server}”, not by you. They reach the agent only if you allow it${
      consent === 'ask'
        ? ', and you are asked again in every task that loads them.'
        : ' - you are asked again if the server changes them.'
    } They cannot change the agent’s rules or approvals.`,
  skillConsentAllow: 'Allow once',
  skillConsentAlways: 'Always for this server',
  skillConsentDeny: 'Deny',
  skillConsentDeclined: 'the user declined the skill',
  deviceModels: {
    title: 'Models on this device',
    bytes: (n) => sizeOf(n),
    size: (size) => `Download ${size}`,
    sizeMemory: (size, memory) => `Download ${size} · needs ${memory} of memory`,
    onDevice: 'On the device',
    partial: 'Partly downloaded',
    selected: 'Chosen',
    licence: 'Licence:',
    licenceOnCard: 'on the model’s card',
    nonCommercial: 'Not for commercial use: its licence allows research and evaluation only.',
    commercialLimited: 'Its licence limits commercial use.',
    fitHeavy: 'A big model for this device: it may be slow, or the browser may close the tab.',
    fitUnknown: 'This browser does not say how much memory the device has: it may not fit.',
    fitTooBig: 'Too large for this device’s memory.',
    fitUnsupported: 'This browser cannot run this model on the device.',
    download: 'Download',
    resume: 'Continue the download',
    stop: 'Stop the download',
    delete: 'Delete the model',
    cancel: 'Cancel',
    progress: (percent) => `Downloading: ${percent}%`,
    progressBytes: (loaded, total) => `Downloading: ${loaded} of ${total}`,
    stopped:
      'Stopped. The files that arrived whole are kept: downloading again goes on from there.',
    failed: 'The download did not finish. Try again.',
    ready: (_model, size) => `Downloaded: ${size} on this device.`,
    kept: 'This browser keeps the model until you delete it.',
    mayEvict: 'This browser did not promise to keep it: it may delete it when space runs short.',
    consentTitle: (model) => `Download ${model}?`,
    consentText: (size) =>
      `${size} will be downloaded and kept in this browser on this device - on a metered connection it costs data. You can delete it here at any time.`,
    consentFrom: (hosts) => `From: ${hosts}.`,
    consentLicence: 'By downloading it you accept its licence:',
    consentOk: (size) => `Download ${size}`,
    deleteAsk: (model, size) => `Delete ${model} (${size}) from this device?`,
    total: (size) => `On this device: ${size}`,
    overLimit: (total, limit) =>
      `The models on this device take ${total} - more than ${limit}. The browser may delete them when space runs short; delete the ones you do not use.`,
    overLimitAfter: (total, limit) =>
      `With this one, the models on this device would take ${total} - more than ${limit}. Check that the device has room.`,
    showAll: 'Show all models',
    showFewer: 'Show fewer models',
    groupChat: 'Chat',
    groupImages: 'Images',
    groupSpeechToText: 'Speech to text',
    groupTextToSpeech: 'Text to speech',
    groupEmbeddings: 'Search by meaning',
    groupOther: 'Other models',
  },
  voice: {
    title: 'Voice conversation',
    assistantName: 'Assistant',
    speakerLine: (name) => `${name}:`,
    notSent: (words) => `Not sent: ${words}`,
    lead: 'The assistant listens, answers aloud and listens again. What is said stays in the chat as text; the sound is not kept.',
    ways: 'How to talk',
    duplexBilling:
      'Billed for every connected minute, silence too: much more than an ordinary live conversation costs.',
    endsBoth: (silence, time) => `It ends by itself ${silence} or ${time}.`,
    endsOne: (when) => `It ends by itself ${when}.`,
    afterSilence: (minutes) =>
      `after ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} of silence`,
    afterTime: (minutes) => `after ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`,
    bothInSettings: 'Both limits can be changed in the settings.',
    oneInSettings: 'The limit can be changed in the settings.',
    headphones: 'Interrupting works more reliably with headphones.',
    autopilotWarning: 'Autopilot will be on for this conversation',
    autopilotWarningNote: (mode) =>
      `The chat is set to “${mode}” now. In a conversation actions run without questions, also ones that cannot be undone. To switch it off, use the button or say “ask me”.`,
    begin: 'Start',
    beginAsking: 'Start without autopilot',
    cancel: 'Cancel',
    conversation: 'Conversation',
    opening: 'Turning the microphone on…',
    listening: 'Listening',
    thinking: 'Thinking',
    speaking: 'Speaking',
    working: 'On the line',
    waiting: 'Waiting for your answer',
    reconnecting: 'Reconnecting…',
    muted: 'Microphone off',
    closing: 'Ending…',
    closingSilence: 'Ending: nobody is speaking',
    closingTime: 'Ending: time is up',
    hintOpening: 'Allow the microphone if the browser asks',
    hintListening: 'Speak as usual',
    hintThinking: 'You can keep talking',
    hintSpeaking: 'Start talking to interrupt',
    hintSpeakingNoVoice: 'Your voice cannot stop it here',
    hintReconnecting: 'Nothing is heard until the connection is back',
    text: 'Text',
    backToVoice: 'Voice',
    end: 'End',
    ended: 'The conversation has ended',
    autopilot: 'Autopilot',
    autopilotOff: 'Switch autopilot off',
    showScreen: 'Show the voice screen',
    showChat: 'Show the chat',
    errorPermission: 'No access to the microphone',
    errorMicrophone: 'The microphone is not available',
    errorLost: 'The microphone was lost',
    errorNetwork: 'No connection',
    errorUnknown: 'The conversation stopped',
    networkHint: 'Check the connection and try again.',
    retry: 'Try again',
    allowTitle: 'Allow this action?',
    allow: 'Allow',
    sayYesOrNo: 'Say “yes” or “no”',
    say: (allow, deny) => `Say “${allow}” or “${deny}”`,
    sayCode: 'Say “yes” and the code you hear, or “no”',
    buttonOnly: 'Only the button can allow this. Say “no” to refuse.',
    tasks: 'Background tasks',
    taskQueued: 'Queued',
    taskWorking: 'Working',
    taskApproval: 'Needs your approval',
    taskAnswer: 'Needs an answer',
    taskDone: 'Done',
    taskTrouble: 'Done with problems',
    taskUnfinished: 'Not done',
    taskFailed: 'Failed',
    taskStopped: 'Stopped',
    taskStopping: 'Stopping…',
    taskOf: (title) => `Task: ${title}`,
    tasksGoOn: 'The conversation is over, the tasks go on',
    taskSteps: (done, planned) => `${done} of ${planned} ${planned === 1 ? 'step' : 'steps'}`,
    taskStepsDone: (done) => `${done} ${done === 1 ? 'step' : 'steps'} done`,
    tasksWorking: (count) => `${count} working`,
    tasksNeedYou: (count) => `${count} ${count === 1 ? 'needs' : 'need'} you`,
    tasksQueued: (count) => `${count} queued`,
    tasksDone: (count) => `${count} done`,
    tasksTrouble: (count) => `${count} with problems`,
    tasksFailed: (count) => `${count} failed`,
    tasksStopped: (count) => `${count} stopped`,
    tasksMore: (count) => `${count} more finished`,
  },
  turns: {
    title: 'Turn by turn',
    lead: 'Hands-free: after a pause, what you said goes to the chat as a message, and the answer is read aloud. While it is read and while the assistant works, the microphone is closed: the stop button ends the reading, then say “finish reading” to hear the rest.',
    leadBargeIn:
      'Hands-free: after a pause, what you said goes to the chat as a message, and the answer is read aloud. Speak to interrupt the reading, then say “finish reading” to hear the rest. While the assistant works, the microphone is closed.',
    leadAutoBargeIn:
      'Hands-free: after a pause, what you said goes to the chat as a message, and the answer is read aloud. Where your voice can be told from the reading, keep talking for a second or two to stop it (a single short word may not), then speak once it listens: what you say over it is not sent. Elsewhere, or if your voice does not stop it, press stop. Say “finish reading” to hear the rest. While the assistant works, the microphone is closed.',
    engines: (recognition, voice) => `Recognition: ${recognition} · Voice: ${voice}`,
    settings: 'Change in settings',
    autopilotWarning: 'Autopilot will be on for this mode',
    autopilotWarningNote: (mode) =>
      `The chat is set to “${mode}” now. While this mode is on, actions run without questions, also ones that cannot be undone. To switch it off, press the shield at the top.`,
    sendingIn: (seconds) => `Sending in ${seconds} s`,
    working: 'The agent is working',
    reading: 'Reading the answer',
    readingOn: 'Reading on',
    settling: 'One moment…',
    hintListening: 'Speak. I send it after a pause',
    hintUnfinished: 'Say “finish reading” to hear the rest',
    hintSettling: 'Speak once I am listening',
    hintWorking: 'The microphone is closed until the answer',
    hintCard: 'Answer in the card above',
    hintQuestion: 'Answer the question above',
    hintAsking: 'Or press in the card',
    hintReading: 'Press stop to interrupt',
    hintReadingBargeIn: 'Speak to interrupt',
    hintReadingStop: 'Keep talking to stop it, or press stop',
    hintReadingFallback: 'It heard itself. Press stop to interrupt',
    hintReadingNoVoice: 'Your voice cannot stop it here. Press stop to interrupt',
    hintResumed: 'Heard “finish reading”',
    problemTranscribe: 'I did not make that out. Say it again',
    problemSpeech: 'The answer could not be read aloud',
    sendNow: 'Send now',
    paused: 'Voice paused.',
    pausedHint: 'Send, and I listen again',
    resume: 'Continue',
    finishReading: 'Finish reading',
    readUpToHere: 'read up to here',
    continuingFromHere: 'continuing from here',
    closedSilence: 'Turn by turn switched off: nothing was said',
    closedTime: 'Turn by turn switched off: time is up',
    closedError: 'Turn by turn stopped',
    ended: 'Turn by turn is off',
    needsRecognition:
      'Talking needs speech recognition. None of the connected providers has it, and neither does this device.',
    needsRecognitionHint:
      'Recognition can be downloaded to the device: free, and no sound is sent anywhere. Or connect a provider.',
    setUp: 'Set up recognition',
  },
}

/** Overrides: any label, with the nested groups merged key by key. */
export type AgentLabelsOverride = Partial<
  Omit<
    AgentLabels,
    | 'status'
    | 'modes'
    | 'commandGroups'
    | 'commandDescriptions'
    | 'thinkingLevels'
    | 'notices'
    | 'tierNames'
    | 'tierReasons'
    | 'escalationReasons'
    | 'subagentStatus'
    | 'graphSkippedBy'
    | 'decisionReasons'
    | 'elicitationErrors'
    | 'elicitationReasons'
    | 'questionReasons'
    | 'fileKinds'
    | 'appSandboxReasons'
    | 'deviceModels'
    | 'chatUnsaved'
    | 'chatCopySpeakers'
    | 'chatSaveReasons'
    | 'voice'
    | 'turns'
  >
> & {
  status?: Partial<AgentLabels['status']>
  modes?: Partial<AgentLabels['modes']>
  commandGroups?: Partial<AgentLabels['commandGroups']>
  commandDescriptions?: Partial<AgentLabels['commandDescriptions']>
  thinkingLevels?: Partial<AgentLabels['thinkingLevels']>
  notices?: Partial<AgentLabels['notices']>
  tierNames?: Partial<AgentLabels['tierNames']>
  tierReasons?: Partial<AgentLabels['tierReasons']>
  escalationReasons?: Partial<AgentLabels['escalationReasons']>
  subagentStatus?: Partial<AgentLabels['subagentStatus']>
  graphSkippedBy?: Partial<AgentLabels['graphSkippedBy']>
  decisionReasons?: Partial<AgentLabels['decisionReasons']>
  elicitationErrors?: Partial<AgentLabels['elicitationErrors']>
  elicitationReasons?: Partial<AgentLabels['elicitationReasons']>
  questionReasons?: Partial<AgentLabels['questionReasons']>
  fileKinds?: Partial<AgentLabels['fileKinds']>
  appSandboxReasons?: Partial<AgentLabels['appSandboxReasons']>
  deviceModels?: Partial<AgentLabels['deviceModels']>
  chatUnsaved?: Partial<AgentLabels['chatUnsaved']>
  chatCopySpeakers?: Partial<AgentLabels['chatCopySpeakers']>
  chatSaveReasons?: Partial<AgentLabels['chatSaveReasons']>
  voice?: Partial<AgentLabels['voice']>
  turns?: Partial<AgentLabels['turns']>
}

const NESTED = [
  'status',
  'modes',
  'commandGroups',
  'commandDescriptions',
  'thinkingLevels',
  'noteAt',
  'tierNames',
  'tierReasons',
  'escalationReasons',
  'subagentStatus',
  'graphSkippedBy',
  'decisionReasons',
  'elicitationErrors',
  'elicitationReasons',
  'questionReasons',
  'fileKinds',
  'appSandboxReasons',
  'chatUnsaved',
  'chatCopySpeakers',
  'chatSaveReasons',
  'deviceModels',
  'voice',
  'turns',
] as const

/** `base` with `over` applied (nested groups merged, not replaced). */
export const mergeLabels = (base: AgentLabels, over?: AgentLabelsOverride): AgentLabels => {
  if (!over) return base
  const out = { ...base, ...over } as AgentLabels
  for (const key of NESTED) {
    if (over[key]) (out as unknown as Record<string, unknown>)[key] = { ...base[key], ...over[key] }
  }
  return out
}
