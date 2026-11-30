// ── Hooks ────────────────────────────────────────────────────────────────────
export { useAgent } from './hooks/use-agent.js'
export type {
  AppToolCall,
  ApproveOptions,
  RunGoalOptions,
  UseAgentOptions,
  UseAgentReturn,
} from './hooks/use-agent.js'
export {
  useChatHistory,
  mergeChatRecord,
  saveChat,
  unchangedSince,
} from './hooks/use-chat-history.js'
export type {
  ChatBase,
  UseChatHistoryOptions,
  UseChatHistoryReturn,
} from './hooks/use-chat-history.js'
export { useVirtualFiles } from './hooks/use-virtual-files.js'
export type { UseVirtualFilesReturn } from './hooks/use-virtual-files.js'
export { useSpeechToText } from './hooks/use-speech-to-text.js'
export type {
  UseSpeechToTextOptions,
  UseSpeechToTextReturn,
  SpeechRecognizerLike,
} from './hooks/use-speech-to-text.js'
export { useAudioRecorder } from './hooks/use-audio-recorder.js'
export type { UseAudioRecorderOptions, UseAudioRecorderReturn } from './hooks/use-audio-recorder.js'
export { useReadAloud } from './hooks/use-read-aloud.js'
export type { UseReadAloudReturn } from './hooks/use-read-aloud.js'
export { useSpeechVoices } from './hooks/use-speech-voices.js'
export {
  MicError,
  RECORDING_DEFAULT_MAX_MS,
  RECORDING_TYPES,
  audioExtensionOf,
  audioTypeOf,
  micProblemOf,
  pickRecordingType,
  recordingSupported,
  startRecording,
  stopTracks,
} from './voice/record.js'
export type {
  MediaRecorderConstructorLike,
  MediaRecorderLike,
  MicProblem,
  RecordedAudio,
  Recording,
  RecordingDeps,
  StartRecordingOptions,
} from './voice/record.js'
export { createRecordingRecognizer } from './voice/recognizer.js'
export type { RecordingRecognizerOptions, TranscribeAudio } from './voice/recognizer.js'
export {
  SpeechOutputError,
  createAudioSpeaker,
  createBrowserSpeaker,
  languageOfText,
  scriptOfLanguage,
  scriptOfText,
  speakableText,
  speechSynthesisSupported,
  splitForSpeech,
  voiceFor,
  voicesOf,
} from './voice/speak.js'
export type {
  AudioLike,
  AudioSpeakerOptions,
  BrowserSpeakerOptions,
  ReadAloudState,
  SpeakText,
  SpeakableOptions,
  SpeechPlayback,
  SpeechScript,
  SpeechSynthesisLike,
  SpeechUtteranceLike,
  SpeechVoiceLike,
  SynthesizeSpeech,
} from './voice/speak.js'
export { useCredentials } from './hooks/use-credentials.js'
export type { UseCredentialsReturn } from './hooks/use-credentials.js'
export { createWebLLMEngine, useWebLLMModel } from './hooks/use-webllm-model.js'
export { useLocalModel } from './hooks/use-local-model.js'
export type {
  LocalModelEngine,
  LocalModelLoadContext,
  LocalModelProgress,
  UseLocalModelOptions,
  UseLocalModelReturn,
} from './hooks/use-local-model.js'
export type {
  UseWebLLMModelReturn,
  UseWebLLMModelOptions,
  WebLLMModelFactory,
} from './hooks/use-webllm-model.js'

// ── Chat history, labels (i18n), composer helpers, images ────────────────────
export { ChatHistoryStore, attachmentsText, chatTitle, newChatId } from './chat-history.js'
export type {
  AttachmentTexts,
  ChatRecord,
  ChatSummary,
  ChatHistoryStoreOptions,
} from './chat-history.js'
export { AgentLabelsProvider, defaultLabels, mergeLabels, useLabels } from './labels.js'
export type { AgentLabels, AgentLabelsOverride, AgentLabelsProviderProps } from './labels.js'
export {
  parseSlash,
  filterCommands,
  attachmentKindOf,
  withAttachments,
  attachmentRefusal,
  ATTACHMENT_BOUNDS,
  attachmentOverLimit,
  attachmentTransformOf,
  messageOverLimit,
  formatElapsed,
  noticesOf,
  steerIntent,
  menuSections,
  menuKeyTarget,
  formatClock,
  micProblemText,
  voiceMessageName,
  textExcerpt,
  excerptNote,
  lineCountOf,
  INPUT_COUNTER_FROM,
  inputCounterShown,
  boxLength,
  insertionFits,
  isOneCharacter,
  longTextRoute,
  overflowOf,
  longTextName,
  attachmentFileName,
  freeAttachmentPath,
  saveAttachments,
  dataUrlParts,
} from './composer.js'
export type {
  SlashCommand,
  ComposerAttachment,
  ComposerNotice,
  NoticeTexts,
  SteerIntent,
  MenuSection,
  AttachmentBounds,
  AttachmentOverLimit,
  AttachmentTransform,
  AttachmentTextOptions,
  TextExcerpt,
  AttachmentFiles,
  SavedAttachments,
} from './composer.js'
export { downscaleImage, imageSizeOf } from './image-resize.js'
export type { DownscaleOptions, ImageSize } from './image-resize.js'

// ── Context ──────────────────────────────────────────────────────────────────
export { AgentProvider, useAgentContext, useOptionalAgentContext } from './context.js'
export type { AgentProviderProps } from './context.js'

// ── Headless state (the pure event → UI reducer, for custom UIs) ─────────────
export {
  agentStateReducer,
  createInitialAgentState,
  lessonsOf,
  subagentTree,
  pendingApprovalsOf,
  agentStatusOf,
} from './state.js'
export type { AgentAction } from './state.js'
// The form inside an `ElicitationView` (types only: the MCP hooks are the `./mcp` entry).
export type {
  McpElicitationFieldSchema,
  McpElicitationRequest,
  McpElicitationResult,
  McpElicitationSchema,
} from './mcp-types.js'
// The prompt's pure half: a form's fields, the answer and its checks, a link, the countdown.
export {
  elicitationFields,
  elicitationFormAnswer,
  elicitationInitialDraft,
  elicitationLink,
  formatCountdown,
} from './elicitation.js'
export type {
  ElicitationControl,
  ElicitationDraft,
  ElicitationDraftValue,
  ElicitationField,
  ElicitationFormOutcome,
  ElicitationIssue,
  ElicitationIssueKind,
  ElicitationLink,
  ElicitationOption,
  ElicitationOutcomeReason,
  PendingElicitation,
} from './elicitation.js'
export type {
  AgentUiState,
  AgentStatus,
  QueuedMessageView,
  UserNoteView,
  ApprovalView,
  SkillConsentView,
  ElicitationView,
  QuestionView,
  BudgetView,
  ChatAttachment,
  ChatMessage,
  CompactionView,
  DecisionView,
  FetchView,
  LessonView,
  MediaView,
  StepEscalationView,
  StepView,
  SubagentNode,
  SubagentView,
  ToolCallView,
  TranscriptView,
  ModelLoadState,
  RemoteRunView,
  ReplanState,
} from './types.js'

// ── Components (optional, pre-styled — import '@dudko.dev/agent-web-react/styles.css') ─
export { AgentChat } from './components/AgentChat.js'
export type {
  AgentChatProps,
  AgentChatSlots,
  AgentChatComponents,
  AgentChatClassNames,
} from './components/AgentChat.js'
export { AgentComposer } from './components/AgentComposer.js'
export type {
  AgentComposerProps,
  ComposerModelChip,
  ComposerModelOption,
  ComposerThinkingChip,
  ConvertedFile,
  ConvertedImage,
} from './components/AgentComposer.js'
export {
  MessageList,
  AttachmentView,
  settleAudioDuration,
  usageLine,
} from './components/MessageList.js'
export type { MessageListProps, ReadAloudOptions } from './components/MessageList.js'
export { ChatHistoryList } from './components/ChatHistoryList.js'
export type { ChatHistoryListProps } from './components/ChatHistoryList.js'
export { LearnedSkills } from './components/LearnedSkills.js'
export type { LearnedSkillsProps } from './components/LearnedSkills.js'
export { MemoryCard } from './components/MemoryCard.js'
export type { MemoryCardProps } from './components/MemoryCard.js'
export { FilesPanel } from './components/FilesPanel.js'
export type { FilesPanelProps } from './components/FilesPanel.js'
export { Composer } from './components/Composer.js'
export type { ComposerProps } from './components/Composer.js'
export { PlanView } from './components/PlanView.js'
export type { PlanViewProps } from './components/PlanView.js'
export { StepList, ToolCallRow, UserNoteRow, decisionNote } from './components/StepList.js'
export type { StepListProps, ToolCallRowProps, RenderToolCall } from './components/StepList.js'
export { SubagentRow, SubagentTree } from './components/SubagentTree.js'
export type {
  RenderSubagent,
  SubagentRowProps,
  SubagentTreeProps,
} from './components/SubagentTree.js'
export { GeneratedMedia, TranscriptBlock, mediaFamilyOf } from './components/Media.js'
export type { GeneratedMediaProps, TranscriptBlockProps } from './components/Media.js'
export {
  FileChip,
  FileChips,
  NamedFileChips,
  SourceView,
  FILE_PREVIEW_CHARS,
} from './components/FileChips.js'
export type {
  FileChipProps,
  FileChipsProps,
  NamedFileChipsProps,
  HtmlPreviewOptions,
  SourceViewProps,
} from './components/FileChips.js'
export {
  SandboxedFrame,
  clampFrameHeight,
  FRAME_MAX_HEIGHT,
  FRAME_MIN_HEIGHT,
} from './components/SandboxedFrame.js'
export type { SandboxedFrameProps } from './components/SandboxedFrame.js'
export { WorkspaceFileLink } from './components/WorkspaceFileLink.js'
export type { WorkspaceFileLinkProps } from './components/WorkspaceFileLink.js'
export {
  buildSandboxedDocument,
  escapeAttribute,
  linkedFilesOf,
  sandboxedCsp,
  sandboxTokens,
  tokenizeHtml,
  withCspFirst,
  withPolicyFirst,
  HTML_PREVIEW_MAX_CHARS,
} from './html-preview.js'
export type { SandboxedDocumentOptions, SourceToken } from './html-preview.js'
export { fileKindOf, fileNameOf } from './file-kinds.js'
export {
  namedFilesOf,
  pathsNamedIn,
  workspacePathOf,
  NAMED_FILES_MAX,
  NAMED_FILES_SCAN_MAX,
  NAMED_FILES_TEXT_MAX,
} from './named-files.js'
export type { NamedFilesOptions } from './named-files.js'
export type { FileKind } from './file-kinds.js'
export { webSearchOf } from './components/format.js'
export type { WebSearchResultView, WebSearchView } from './components/format.js'
export { ToolApprovalPrompt } from './components/ToolApprovalPrompt.js'
export type { ToolApprovalPromptProps } from './components/ToolApprovalPrompt.js'
// Pictures open in the page (what <MessageList> does with a thumbnail).
export {
  ImageViewer,
  ImageThumb,
  ImageViewerProvider,
  imageExtensionOf,
} from './components/ImageViewer.js'
export type {
  ImageViewerProps,
  ImageThumbProps,
  RenderImageViewer,
  ViewerImage,
} from './components/ImageViewer.js'
// The transcript's scroll position while an answer arrives (what <AgentChat> does).
export { useFollowScroll } from './hooks/use-follow-scroll.js'
export {
  followsAfterResize,
  followsAfterScroll,
  FOLLOW_LEAVE_PX,
  FOLLOW_REJOIN_PX,
} from './follow-scroll.js'
export type { ScrollMeasure } from './follow-scroll.js'
export { createApprovalQueue } from './approval-queue.js'
export type { ApprovalQueue } from './approval-queue.js'
export { ElicitationPrompt } from './components/ElicitationPrompt.js'
export type { ElicitationPromptProps } from './components/ElicitationPrompt.js'
// The model's questions to the person (ask_user): the queue behind useAgent's answerQuestion,
// the answers a prompt builds, and the card.
export {
  ASK_USER_TOOL_NAME,
  askUserOutputKept,
  askUserWith,
  createQuestionQueue,
  QUESTION_TIMEOUT_MS,
  questionChoiceOf,
  questionOtherOf,
  questionTimeoutOf,
  withoutOwnWords,
} from './questions.js'
export type {
  PendingQuestion,
  QuestionOutcomeReason,
  QuestionQueue,
  QuestionQueueOptions,
} from './questions.js'
export { QuestionPrompt } from './components/QuestionPrompt.js'
export type { QuestionPromptProps } from './components/QuestionPrompt.js'
export { ApprovalModeSwitch } from './components/ApprovalModeSwitch.js'
export type { ApprovalModeSwitchProps } from './components/ApprovalModeSwitch.js'
export { ContextMeter } from './components/ContextMeter.js'
export type { ContextMeterProps } from './components/ContextMeter.js'
export { ModelLoadBar } from './components/ModelLoadBar.js'
export type { ModelLoadBarProps } from './components/ModelLoadBar.js'
export { UsageBadge } from './components/UsageBadge.js'
export type { UsageBadgeProps } from './components/UsageBadge.js'
export { ApiKeyForm } from './components/ApiKeyForm.js'
export type { ApiKeyFormProps } from './components/ApiKeyForm.js'

// ── Convenience re-exports from the core (a peer dep), so a React app can
//    import the agent primitives it needs from one place. ──────────────────────
export {
  createAgent,
  defineTool,
  defineSkill,
  parseSkillMarkdown,
  loadSkillFromUrl,
  createRunControl,
  createSubagentTool,
  serveSubagentWorker,
  markReadOnly,
  createWebLLMModel,
  preloadWebLLMModel,
  unloadWebLLMModel,
  isWebGPUAvailable,
  VaultCredentialStore,
  MemoryCredentialStore,
  MemoryStore,
  IndexedDBStore,
  VirtualFileSystem,
  createFileTools,
  MemorySkillStore,
  VfsSkillStore,
  AttachmentsNotSupportedError,
  ImagesNotSupportedError,
  supportsImages,
  supportsPdf,
  // Several tabs: change notices, one runner per session, a run watched from another tab.
  onStorageChange,
  postStorageChange,
  watchSession,
  SessionBusyError,
} from '@dudko.dev/agent-web'
export type {
  Agent,
  RunControl,
  RunOptions,
  RunResult,
  SubagentInfo,
  BrowserAgentConfig,
  AgentEvent,
  AgentEventHandler,
  AgentTool,
  AgentToolSet,
  CredentialStore,
  ProviderModelSpec,
  ProviderType,
  ModelInput,
  LogLevel,
  AgentLoggerSink,
  IPlan,
  IPlanStep,
  IStepResult,
  IToolCall,
  IUsage,
  Skill,
  SkillStore,
  LearningConfig,
  ThinkingSetting,
  ThinkingLevel,
  TokenLimits,
  CompactionConfig,
  CompactResult,
  ToolApprovalConfig,
  ToolApprovalContext,
  ToolApprovalMode,
  ToolApprovalRequest,
  AskUserAnswer,
  AskUserConfig,
  AskUserContext,
  AskUserHandler,
  AskUserOption,
  AskUserRequest,
  SubagentToolOptions,
  SubagentWorkerConfig,
  RunFile,
  VirtualFile,
  VirtualFileInfo,
  FileToolsOptions,
  StorageChange,
  StorageChangeKind,
  StorageChangeOp,
  SessionHolder,
  SessionLockMode,
  SessionRunState,
  SessionWatch,
  WatchSessionOptions,
} from '@dudko.dev/agent-web'

// ── MCP Apps (an app a server's tool came with, in a sandboxed frame) ───────
export { McpAppFrame, McpAppLine } from './components/McpAppFrame.js'
export type { McpAppFrameProps, McpAppLineProps } from './components/McpAppFrame.js'
export { AppRequestPrompt } from './components/AppRequestPrompt.js'
export type { AppRequestPromptProps } from './components/AppRequestPrompt.js'
export { ArmedButton } from './components/ArmedButton.js'
export type { ArmedButtonProps } from './components/ArmedButton.js'
export { createPromptArming, PROMPT_ARM_MS } from './prompt-arming.js'
export type { PromptArming } from './prompt-arming.js'
export { isApprovalOfApp, useMcpAppHost } from './hooks/use-mcp-app-host.js'
export type {
  AppDownloadView,
  AppRequestAnswerOptions,
  AppRequestView,
  McpAppHost,
  McpAppsConnectionLike,
  UseMcpAppHostOptions,
} from './hooks/use-mcp-app-host.js'
export {
  APP_DEFAULT_HEIGHT,
  APP_HEIGHT_CEILING,
  APP_HEIGHT_SCREENS,
  APP_MAX_HEIGHT,
  APP_MIN_HEIGHT,
  appHeightCap,
  nextAppHeightCap,
  appDisplayModeAllowed,
  appDownloadOf,
  appDownloadRefusal,
  appFileExtensionOf,
  appFileNameOf,
  appGestureOf,
  appLinkOf,
  appMessageTextOf,
  appMimeTypeOf,
  appSamplingErrorOf,
  buildMcpAppDocument,
  clampAppHeight,
  grantedAppCsp,
  MCP_APP_DISPLAY_MODES,
  MCP_APP_MAX_ARGS_CHARS,
  MCP_APP_MAX_DOWNLOAD_BYTES,
  MCP_APP_MAX_FILE_NAME_CHARS,
  MCP_APP_MAX_IN_FLIGHT,
  MCP_APP_MAX_MESSAGE_CHARS,
  MCP_APP_MAX_URL_CHARS,
  MCP_APP_NOTIFICATIONS,
  MCP_APP_OPTIONAL_REQUESTS,
  MCP_APP_PROTOCOL_VERSION,
  MCP_APP_REFUSED,
  MCP_APP_REFUSED_DOWNLOAD_EXTENSIONS,
  MCP_APP_REFUSED_DOWNLOAD_TYPES,
  MCP_APP_RELAY,
  MCP_APP_REQUESTS,
  MCP_APP_SANDBOX_FRAME_TOKENS,
  MCP_APP_SANDBOX_GRACE_MS,
  MCP_APP_SANDBOX_SERVER,
  MCP_APP_SANDBOX_TIMEOUT_MS,
  McpAppBridge,
  mcpAppCsp,
  mcpAppHostCapabilities,
  McpAppRpcError,
  resolveAppDownload,
  saveAppFile,
  // An app on an origin of its own (the sandbox proxy; the page itself is `./mcp-app-sandbox`).
  buildMcpAppSandboxShell,
  McpAppSandboxLink,
  mcpAppSandboxProxyUrl,
  mcpAppSandboxShellCsp,
  mcpAppSandboxTarget,
} from './mcp-app.js'
export type {
  AppDownload,
  AppFileSaverEnv,
  AppLink,
  AppReadyDownload,
  AppResourceReader,
  McpAppBridgeHandlers,
  McpAppDisplayMode,
  McpAppBridgeOptions,
  McpAppRpcMessage,
  McpAppSandboxInput,
  McpAppSandboxLinkOptions,
  McpAppSandboxOptions,
  McpAppSandboxReason,
  McpAppSandboxTarget,
} from './mcp-app.js'
export {
  isMcpAppSandboxMessage,
  MCP_APP_POLICY_TOKEN_MAX_CHARS,
  MCP_APP_SANDBOX_PROXY_READY,
  MCP_APP_SANDBOX_RESOURCE_READY,
  MCP_APP_SCHEME_PARAM,
  mcpAppColorScheme,
  mcpAppPolicyToken,
} from './mcp-app-policy.js'
export type { McpAppColorScheme } from './mcp-app-policy.js'
export type { AppView } from './types.js'
export type {
  AppToolCallRequest,
  McpAppCsp,
  McpAppResource,
  McpAppToolResult,
} from '@dudko.dev/agent-web'
