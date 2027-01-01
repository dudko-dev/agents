/// The chat of the dudko_agent LLM agent for Flutter: one controller for an agent on the device
/// and an agent on a server, keys at rest, saved chats, and the chat's widgets.
library;

export 'package:dudko_agent/dudko_agent.dart'
    show
        RunFile,
        CompactResult,
        VirtualFileSystem,
        VirtualFile,
        VirtualFileInfo,
        VfsStore,
        VfsHeaderStore,
        MemoryVfsStore;

export 'src/canvas/geometry.dart';
export 'src/canvas/labels.dart';
// For a host's own model picker: the rows as the chat's lists them, and the pinned and recent.
export 'src/composer/model_search.dart'
    show PickerModel, PickerRow, pickerRows, pinnedMax, recentMax, togglePin, withRecent;
export 'src/controller/controller.dart';
export 'src/controller/hidden_chats.dart' show ChatActivity, HiddenChatFollower;
export 'src/controller/local_controller.dart';
export 'src/controller/queues.dart';
export 'src/controller/remote_controller.dart';
export 'src/controller/sse.dart';
export 'src/controller/thinking.dart';
export 'src/state/json.dart';
export 'src/state/pipeline_state.dart';
export 'src/state/questions.dart';
export 'src/state/reducer.dart';
export 'src/state/types.dart';
export 'src/markdown/parse.dart';
export 'src/pipeline/edit.dart';
export 'src/pipeline/graph_layout.dart';
export 'src/mcp/elicitation_form.dart';
export 'src/mcp/enterprise_key.dart';
export 'src/mcp/mcp_app.dart';
export 'src/mcp/mcp_app_host.dart';
export 'src/mcp/mcp_app_surface.dart' hide McpAppRelay;
export 'src/mcp/mcp_app_window.dart';
export 'src/mcp/loopback_redirect.dart' show mcpLoopbackCallbackPath, mcpLoopbackRedirectUrl;
export 'src/mcp/mcp_servers.dart';
export 'src/mcp/os_version.dart' show mcpOperatingSystemVersion;
export 'src/l10n/labels.dart';
export 'src/local_model/local_model.dart';
export 'src/page_context/frame_context.dart';
export 'src/page_context/page_context.dart';
export 'src/page_context/page_env.dart' show defaultPageContextPlatform;
export 'src/search/chat_search.dart';
export 'src/search/file_search.dart';
export 'src/search/match.dart' hide wordsIn;
export 'src/search/progressive.dart' show SearchResults;
// The storage ports a host passes the stores below, and the key rule they follow (a
// `SqliteStorage` of `package:dudko_agent_store_sqlite/dudko_agent_store_sqlite.dart` on a device -
// the host adds that package, this one does not depend on it): the pure-Dart library only, so the
// web build keeps compiling.
export 'package:dudko_agent_store/ports.dart'
    show StorageBackend, StorageError, StorageErrorCode, StorageNotice, keyBack, keyOf;
export 'src/store/chat_binding.dart';
export 'src/store/chat_history.dart';
export 'src/store/chat_store.dart';
export 'src/store/port_chat_store.dart';
export 'src/store/port_stores.dart';
export 'src/sync/sync.dart';
export 'src/vault/vault.dart';
export 'src/theme/theme.dart';
export 'src/voice/read_aloud.dart';
export 'src/voice/recognizer.dart';
export 'src/voice/session/read_position.dart';
export 'src/widgets/agent_chat.dart';
export 'src/widgets/composer.dart';
export 'src/widgets/device_models.dart';
export 'src/widgets/files.dart';
export 'src/widgets/file_list.dart' show FilesList, FilesViewState, MiddleEllipsis;
export 'src/files/tree.dart';
export 'src/files/zip_write.dart';
export 'src/widgets/motion.dart' show AgentMotion, ChatMotion, ChatMotionScope;
export 'src/widgets/follow_scroll.dart';
export 'src/widgets/format.dart';
export 'src/widgets/image_viewer.dart';
export 'src/files/html_preview.dart' hide escapeAttribute, cspMetaTag;
export 'src/files/named_files.dart' hide workspacePathOf;
export 'src/files/sandboxed_surface.dart';
export 'src/files/preview_window.dart';
export 'src/composer/save_attachments.dart';
export 'src/widgets/graph.dart';
export 'src/widgets/icons.dart';
export 'src/widgets/graph_canvas.dart';
export 'src/widgets/host_settings.dart';
export 'src/widgets/svg_path.dart';
export 'src/widgets/markdown_view.dart';
export 'src/widgets/mcp.dart';
export 'src/widgets/mcp_app.dart';
export 'src/widgets/media.dart';
export 'src/widgets/messages.dart';
export 'src/widgets/notebook.dart';
export 'src/widgets/page_context_chip.dart';
export 'src/widgets/parts.dart' hide UsagePart, usageParts;
export 'src/widgets/prompts.dart';
export 'src/widgets/reveal.dart' show MessageReveal;
export 'src/widgets/site_write.dart';
export 'src/widgets/steps.dart';
export 'src/widgets/subagents.dart';
export 'src/widgets/voice_slot.dart';
