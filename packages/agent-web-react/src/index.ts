// ── Hooks ────────────────────────────────────────────────────────────────────
export { useAgent } from './hooks/use-agent.js'
export type {
  ApprovalChange,
  HostChangeInfo,
  HostChangeState,
  HostSettingsHandle,
} from '@dudko.dev/agent-web-ui'
export { useRemoteAgent } from './hooks/use-remote-agent.js'
export type {
  RemoteAgentHeaders,
  RemoteAgentOptions,
  UseRemoteAgentOptions,
} from './hooks/use-remote-agent.js'
export type {
  AgentRunInfo,
  AgentRunOutcome,
  AppToolCall,
  ApproveOptions,
  ChatActivity,
  ChatView,
  HiddenChatFollower,
  RunGoalOptions,
  RunRefusal,
  UseAgentOptions,
  UseAgentReturn,
} from './hooks/use-agent.js'
export {
  useChatHistory,
  mergeChatRecord,
  saveChat,
  saveUnsavedChats,
  unchangedSince,
} from './hooks/use-chat-history.js'
export type {
  ChatBase,
  UndeletedChat,
  UnsavedChat,
  UseChatHistoryOptions,
  UseChatHistoryReturn,
} from './hooks/use-chat-history.js'
export { forgetUnsavedChats, watchUnsavedChats } from './unsaved-chats.js'
export { useChatBinding } from './hooks/use-chat-binding.js'
export type { UseChatBindingOptions, UseChatBindingReturn } from './hooks/use-chat-binding.js'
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
} from '@dudko.dev/agent-web-ui'
export type {
  MediaRecorderConstructorLike,
  MediaRecorderLike,
  MicProblem,
  RecordedAudio,
  Recording,
  RecordingDeps,
  StartRecordingOptions,
} from '@dudko.dev/agent-web-ui'
export { createRecordingRecognizer } from '@dudko.dev/agent-web-ui'
export type { RecordingRecognizerOptions, TranscribeAudio } from '@dudko.dev/agent-web-ui'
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
} from '@dudko.dev/agent-web-ui'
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
} from '@dudko.dev/agent-web-ui'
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
export { ChatHistoryStore, attachmentsText, chatTitle, newChatId } from '@dudko.dev/agent-web-ui'
export { chatAsText, saveFailureReason } from '@dudko.dev/agent-web-ui'
export type { SaveFailureReason } from '@dudko.dev/agent-web-ui'
// A saved chat bound to the host (`<AgentChat chatId onChatChange>`): the id rule, the fragment.
export {
  chatFragment,
  chatIdOf,
  chatIdOfFragment,
  createChatBinding,
  isChatId,
} from '@dudko.dev/agent-web-ui'
export { isChatRecordStore, isDraft, CHAT_DRAFT_NOTICE } from '@dudko.dev/agent-web-ui'
// Search over the saved chats and the workspace (the panels' fields; a search of your own).
export { searchChats, searchFiles, SearchUnreadError } from '@dudko.dev/agent-web-ui'
export type {
  ChatSearchHit,
  ChatSearchProvider,
  ChatSearchStore,
  FileSearchHit,
  FileSearchProvider,
  FileSearchSource,
  SearchSnippet,
  TextRange,
} from '@dudko.dev/agent-web-ui'
export type {
  AttachmentTexts,
  ChatBinding,
  ChatBindingOptions,
  ChatBindingSnapshot,
  ChatBindingView,
  ChatChange,
  ChatChangeCause,
  ChatRecordStore,
  ChatMark,
  ChatRecord,
  ChatSummary,
  ChatHistoryStoreOptions,
} from '@dudko.dev/agent-web-ui'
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
} from '@dudko.dev/agent-web-ui'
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
} from '@dudko.dev/agent-web-ui'
export { downscaleImage, imageSizeOf } from '@dudko.dev/agent-web-ui'
export type { DownscaleOptions, ImageSize } from '@dudko.dev/agent-web-ui'

// ── Context ──────────────────────────────────────────────────────────────────
export {
  AgentProvider,
  RemoteAgentProvider,
  useAgentContext,
  useOptionalAgentContext,
} from './context.js'
export type { AgentProviderProps, RemoteAgentProviderProps } from './context.js'

// ── Headless state (the pure event → UI reducer, for custom UIs) ─────────────
export {
  agentStateReducer,
  createInitialAgentState,
  lessonsOf,
  subagentTree,
  pendingApprovalsOf,
  agentStatusOf,
} from '@dudko.dev/agent-web-ui'
export type { AgentAction } from '@dudko.dev/agent-web-ui'
// The form inside an `ElicitationView` (types only: the MCP hooks are the `./mcp` entry).
export type {
  McpElicitationFieldSchema,
  McpElicitationRequest,
  McpElicitationResult,
  McpElicitationSchema,
} from '@dudko.dev/agent-web-ui'
// The prompt's pure half: a form's fields, the answer and its checks, a link, the countdown.
export {
  elicitationFields,
  elicitationFormAnswer,
  elicitationInitialDraft,
  elicitationLink,
  formatCountdown,
} from '@dudko.dev/agent-web-ui'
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
} from '@dudko.dev/agent-web-ui'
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
} from '@dudko.dev/agent-web-ui'

// ── Components (optional, pre-styled — import '@dudko.dev/agent-web-react/styles.css') ─
export { AgentChat } from './components/AgentChat.js'
export type {
  AgentChatProps,
  GraphSheetRenderProps,
  AgentChatSlots,
  AgentChatComponents,
  AgentChatClassNames,
  AgentChatTurns,
  AgentChatTurnsParts,
  AgentChatTurnsShape,
  AgentChatVoice,
  AgentChatVoiceShape,
  AgentChatVoiceParts,
} from './components/AgentChat.js'
export { AgentComposer } from './components/AgentComposer.js'
export type {
  AgentComposerProps,
  ComposerModelChip,
  ComposerModelOption,
  ComposerThinkingChip,
  ComposerVoiceEntry,
  ComposerVoiceTurns,
  ConvertedFile,
  ConvertedImage,
} from './components/AgentComposer.js'
export {
  MessageList,
  AttachmentView,
  settleAudioDuration,
  usageLine,
} from './components/MessageList.js'
export type {
  ChatTurnsReading,
  MessageListProps,
  ReadAloudOptions,
} from './components/MessageList.js'
export { ChatHistoryList } from './components/ChatHistoryList.js'
export type { ChatHistoryListProps } from './components/ChatHistoryList.js'
export { LearnedSkills } from './components/LearnedSkills.js'
export type { LearnedSkillsProps } from './components/LearnedSkills.js'
export { MemoryCard } from './components/MemoryCard.js'
export type { MemoryCardProps } from './components/MemoryCard.js'
export {
  HostAddress,
  HostChangeNote,
  HostSettingsCard,
  hostValueText,
} from './components/HostSettings.js'
export type { HostChangeNoteProps, HostSettingsCardProps } from './components/HostSettings.js'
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
} from '@dudko.dev/agent-web-ui'
export type { SandboxedDocumentOptions, SourceToken } from '@dudko.dev/agent-web-ui'
export { fileKindOf, fileNameOf } from '@dudko.dev/agent-web-ui'
export {
  namedFilesOf,
  pathsNamedIn,
  workspacePathOf,
  NAMED_FILES_MAX,
  NAMED_FILES_SCAN_MAX,
  NAMED_FILES_TEXT_MAX,
} from '@dudko.dev/agent-web-ui'
export type { NamedFilesOptions } from '@dudko.dev/agent-web-ui'
export type { FileKind } from '@dudko.dev/agent-web-ui'
export { webSearchOf } from '@dudko.dev/agent-web-ui'
export type { WebSearchResultView, WebSearchView } from '@dudko.dev/agent-web-ui'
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
export type { FollowScroll } from './hooks/use-follow-scroll.js'
export {
  followsAfterResize,
  followsAfterScroll,
  FOLLOW_LEAVE_PX,
  FOLLOW_REJOIN_PX,
} from '@dudko.dev/agent-web-ui'
export type { ScrollMeasure } from '@dudko.dev/agent-web-ui'
export { createApprovalQueue } from '@dudko.dev/agent-web-ui'
export type { ApprovalQueue } from '@dudko.dev/agent-web-ui'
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
} from '@dudko.dev/agent-web-ui'
export type {
  PendingQuestion,
  QuestionOutcomeReason,
  QuestionQueue,
  QuestionQueueOptions,
} from '@dudko.dev/agent-web-ui'
export { QuestionPrompt } from './components/QuestionPrompt.js'
export type { QuestionPromptProps } from './components/QuestionPrompt.js'
export { ApprovalModeSwitch } from './components/ApprovalModeSwitch.js'
export type { ApprovalModeSwitchProps } from './components/ApprovalModeSwitch.js'
export { ContextMeter } from './components/ContextMeter.js'
export type { ContextMeterProps } from './components/ContextMeter.js'
export { ModelLoadBar } from './components/ModelLoadBar.js'
export type { ModelLoadBarProps } from './components/ModelLoadBar.js'
// Models on this device: the component, and the ui package's view model behind it.
export { DeviceModels } from './components/DeviceModels.js'
export type { DeviceModelsProps } from './components/DeviceModels.js'
export {
  DEVICE_MODELS_WARN_BYTES,
  deviceModelsView,
  deviceModelConsent,
  deviceModelFitOf,
  deviceModelsReducer,
  deviceModelCounts,
  deviceModelOffered,
} from '@dudko.dev/agent-web-ui'
export type {
  DeviceModelInfo,
  DeviceModelStatus,
  DeviceModelLicence,
  DeviceModelFit,
  DeviceModelPhase,
  DeviceModelPersistence,
  DeviceModelRowView,
  DeviceModelsView,
  DeviceModelsViewInput,
  DeviceModelConsent,
  DeviceAbility,
  DeviceModelsAction,
  DeviceModelsStatuses,
  DeviceModelsLabels,
} from '@dudko.dev/agent-web-ui'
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
export { createPromptArming, PROMPT_ARM_MS } from '@dudko.dev/agent-web-ui'
export type { PromptArming } from '@dudko.dev/agent-web-ui'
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
} from '@dudko.dev/agent-web-ui/mcp-app'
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
} from '@dudko.dev/agent-web-ui/mcp-app'
export {
  isMcpAppSandboxMessage,
  MCP_APP_POLICY_TOKEN_MAX_CHARS,
  MCP_APP_SANDBOX_PROXY_READY,
  MCP_APP_SANDBOX_RESOURCE_READY,
  MCP_APP_SCHEME_PARAM,
  mcpAppColorScheme,
  mcpAppPolicyToken,
} from '@dudko.dev/agent-web-ui/mcp-app'
export type { McpAppColorScheme } from '@dudko.dev/agent-web-ui/mcp-app'
export type { AppView } from '@dudko.dev/agent-web-ui'
export type {
  AppToolCallRequest,
  McpAppCsp,
  McpAppResource,
  McpAppToolResult,
} from '@dudko.dev/agent-web'
