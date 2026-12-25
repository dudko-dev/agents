// The host's side of MCP Apps for a chat: a port of agent-web-react's `useMcpAppHost`. It reads an
// app from its own server, puts each tool call an app asks for through the agent's consent gate,
// and holds the app's other requests - a link, a message, a file, a sampling request - until the
// person answers on a card (`AppRequestPrompt`). One question per app at a time; an answer acts
// only from the person's own press (the link opened, the file saved, right there).
import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:flutter/foundation.dart';

import 'mcp_app.dart';
import 'mcp_app_surface.dart' show mcpAppSurfaceSupported;

/// A file an app asks to save, as the prompt shows it (the bytes stay with the host).
class AppDownloadView {
  const AppDownloadView({
    required this.name,
    this.mimeType,
    required this.size,
    required this.source,
  });
  final String name;
  final String? mimeType;
  final int size;

  /// `embedded` | `link`.
  final String source;
}

/// What an app asks for besides a tool call, waiting for the person.
class AppRequestView {
  const AppRequestView({
    required this.id,
    required this.appId,
    required this.server,
    required this.kind,
    this.link,
    this.text,
    this.download,
    this.sampling,
  });
  final String id;

  /// The app (`AppView.id`, the state's `apps[].id`) that asks.
  final String appId;
  final String server;

  /// `link` | `message` | `download` | `sampling`.
  final String kind;
  final AppLink? link;
  final String? text;
  final AppDownloadView? download;
  final AppSamplingView? sampling;
}

/// An app as the state holds it (`AgentUiState.apps[]`): the fields the host reads.
class McpAppRef {
  const McpAppRef({
    required this.id,
    required this.server,
    required this.toolName,
    required this.resourceUri,
    required this.input,
    this.result,
  });
  factory McpAppRef.fromJson(Map<String, Object?> j) => McpAppRef(
    id: j['id']! as String,
    server: j['server']! as String,
    toolName: j['toolName']! as String,
    resourceUri: j['resourceUri']! as String,
    input: j['input'] is Map ? (j['input']! as Map).cast<String, Object?>() : const {},
    result: j['result'],
  );
  final String id;
  final String server;
  final String toolName;
  final String resourceUri;
  final Map<String, Object?> input;
  final Object? result;
}

/// A pending consent request of THIS frame (`approval.app.frame`); for a request that names no
/// frame, one of this app's server and resource (agent-web-ui's `isApprovalOfApp`).
bool isApprovalOfApp(Map<String, Object?> approval, McpAppRef app) {
  final a = approval['app'];
  if (approval['status'] != 'pending' || a is! Map) return false;
  return a['frame'] != null
      ? a['frame'] == app.id
      : a['server'] == app.server && a['resourceUri'] == app.resourceUri;
}

/// The agent's consent gate for an app's call (`LocalAgentController.approveAppToolCall`).
typedef AppToolCallGate =
    Future<void> Function(AppToolCallRequest call, {String? frame, AbortSignal? signal});

/// The agent's seam for an app's sampling request (`LocalAgentController.sampleForApp`).
typedef AppSampler =
    Future<Map<String, Object?>> Function({
      required String server,
      required String resourceUri,
      required Object? params,
      required Future<bool> Function(AppSamplingView view) approve,
      AbortSignal? signal,
    });

/// Saves a file the person accepted. Called from their press only.
typedef AppFileSaver = Future<void> Function(String name, String? mimeType, Uint8List bytes);

/// Opens a link the person accepted, outside the chat. Called from their press only.
typedef AppLinkOpener = Future<void> Function(Uri url);

class _Waiting {
  _Waiting(this.request, this.done, {this.file, this.appKey});
  final AppRequestView request;
  final void Function(bool) done;
  final AppReadyDownload? file;
  final String? appKey;
}

var _seq = 0;

McpAppRpcError _refused(String message) => McpAppRpcError(mcpAppRefused, message);

/// The host of MCP Apps for a chat. [connectionOf] gives the apps' side of a server's connection
/// (`McpServers.appsOf`); [approve] is the agent's consent gate for an app's tool calls.
class McpAppHost extends ChangeNotifier {
  /// Whether this platform can show an MCP App (the web, Android, iOS and macOS in the chat; Linux
  /// and Windows in a window of its own, having no web view Flutter can embed). Where it cannot, the MCP Apps extension
  /// (`io.modelcontextprotocol/ui`) is NOT declared to a server (`McpServers`, both protocol
  /// revisions): by the extension's own negotiation the server then answers with its text results,
  /// and no tool meant for an app alone is offered. The seam a host (or a test) sets: [supportedOverride].
  static bool get supported => supportedOverride ?? mcpAppSurfaceSupported();

  /// Overrides [supported] (null: the platform decides). For tests and for a host with a surface
  /// of its own.
  static bool? supportedOverride;

  McpAppHost({
    required this.connectionOf,
    this.approve,
    this.openUrl,
    this.saveFile,
    this.sampler,
    this.sandboxUrl,
    this.pageOrigin,
    this.sandboxTimeoutMs,
    this.allowFullscreen = true,
    this.connections,
  }) {
    connections?.addListener(_changed);
  }

  /// The apps' side of a server's connection, or null when it is not connected with apps on.
  final McpAppsConnection? Function(String server) connectionOf;
  final AppToolCallGate? approve;

  /// Tells when a server connects or leaves (the `McpServers`): an app drawn before its server
  /// was connected - after a restart of the host app - is then shown on its own.
  final Listenable? connections;

  /// Opens an accepted link (without it, `ui/open-link` is always refused).
  final AppLinkOpener? openUrl;

  /// Saves an accepted file. Without it, `ui/download-file` is not offered.
  final AppFileSaver? saveFile;

  /// Answers an app's sampling request with the agent's model. Without it, not offered.
  final AppSampler? sampler;

  /// The sandbox page's URL (`/sandbox/v1`, `{server}` allowed in the host name): apps run there,
  /// on an origin of their own. Without it no app is shown.
  final String? sandboxUrl;

  /// The origin the frame's page has (the sandbox page's allowed hosts must include it). On the
  /// web, the page's own; on a device, the origin the WebView's page is given - on Linux and
  /// Windows the origin of the app window's top document (https, or http on loopback).
  final String? pageOrigin;
  final int? sandboxTimeoutMs;

  /// Offer apps full screen (`availableDisplayModes`).
  final bool allowFullscreen;

  final Map<String, _Waiting> _waiting = {};
  final List<AppRequestView> _requests = [];
  final Set<String> _samplingAllowed = {};
  final Map<String, int> _gated = {};
  List<Map<String, Object?>> _approvals = const [];
  ({String id, String text})? _draft;
  bool _disposed = false;

  /// Links, messages, files and sampling requests waiting for the person.
  List<AppRequestView> get requests => List.unmodifiable(_requests);

  /// The last message the person accepted: the composer appends it as a draft (never sends it).
  ({String id, String text})? get draft => _draft;

  bool get downloads => saveFile != null;
  bool get sampling => sampler != null;

  /// The pending consent requests of the agent (`snapshot.state.approvals`): an app's are its
  /// "waiting".
  set approvals(List<Map<String, Object?>> value) {
    _approvals = value;
  }

  void _changed() {
    if (!_disposed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    connections?.removeListener(_changed);
    for (final w in [..._waiting.values]) {
      w.done(false);
    }
    _waiting.clear();
    super.dispose();
  }

  Future<bool> _ask(
    AppRequestView Function(String id) make, {
    required String appId,
    AbortSignal? signal,
    AppReadyDownload? file,
    String? appKey,
  }) {
    // One question per app at a time: an app cannot pile up prompts.
    if (_waiting.values.any((w) => w.request.appId == appId)) {
      return Future.error(_refused('Another request of this app is waiting for the user'));
    }
    if (signal?.aborted ?? false) return Future.value(false);
    if (_disposed) return Future.value(false);
    _seq += 1;
    final request = make('app-request-$_seq');
    final c = Completer<bool>();
    void Function()? off;
    void done(bool ok) {
      if (_waiting.remove(request.id) == null) return;
      off?.call();
      _requests.removeWhere((r) => r.id == request.id);
      _changed();
      c.complete(ok);
    }

    off = signal?.addListener(() => done(false));
    _waiting[request.id] = _Waiting(request, done, file: file, appKey: appKey);
    _requests.add(request);
    _changed();
    return c.future;
  }

  /// The person's answer to a request, from their press: an accepted link is opened and an
  /// accepted file saved right here, nowhere else. [always] (a sampling request): this app's next
  /// requests are not asked about while this host lives.
  Future<void> answer(String id, bool accept, {bool always = false}) async {
    final w = _waiting[id];
    if (w == null) return;
    final r = w.request;
    if (accept && r.kind == 'link' && r.link != null) {
      final open = openUrl;
      if (open == null) {
        w.done(false);
        return;
      }
      unawaited(open(Uri.parse(r.link!.href)).catchError((_) {}));
    }
    if (accept && r.kind == 'message' && r.text != null) {
      _draft = (id: id, text: r.text!);
    }
    if (accept && r.kind == 'download' && w.file != null) {
      try {
        await saveFile!(w.file!.name, w.file!.mimeType, w.file!.bytes);
      } catch (_) {
        w.done(false);
        return;
      }
    }
    if (accept && always && r.kind == 'sampling' && w.appKey != null) {
      _samplingAllowed.add(w.appKey!);
    }
    w.done(accept);
  }

  /// The app's HTML, read from its own server.
  Future<McpAppResource> read(McpAppRef app, {AbortSignal? signal}) {
    final c = connectionOf(app.server);
    if (c == null) return Future.error(StateError('no connection to the server “${app.server}”'));
    return c.readUiResource(app.server, app.resourceUri, signal: signal);
  }

  /// The tool an app's tool-info names.
  McpAppTool? tool(McpAppRef app) => connectionOf(app.server)?.appTool(app.server, app.toolName);

  /// An app's `tools/call`: the agent's consent gate first, then the call. Throws when refused.
  Future<Map<String, Object?>> callTool(
    McpAppRef app,
    String name,
    Map<String, Object?> args, {
    AbortSignal? signal,
  }) async {
    final c = connectionOf(app.server);
    if (c == null) throw _refused('The server “${app.server}” is not connected');
    // Only a tool of the app's OWN server that lets apps call it.
    final t = c.appTool(app.server, name);
    if (t == null) {
      throw McpAppRpcError(
        -32602,
        'This app may not call “${name.length > 80 ? name.substring(0, 80) : name}”',
      );
    }
    final gate = approve;
    if (gate == null) throw _refused('This host cannot ask the user about an app’s tool calls');
    _gated[app.id] = (_gated[app.id] ?? 0) + 1;
    _changed();
    try {
      await gate(
        AppToolCallRequest(
          tool: t.key,
          toolName: name,
          server: app.server,
          resourceUri: app.resourceUri,
          input: args,
          readOnly: t.readOnly,
          serverId: t.serverId.isEmpty ? null : t.serverId,
        ),
        frame: app.id,
        signal: signal,
      );
    } catch (err) {
      throw _refused(err is ToolDeniedError ? 'Tool call denied by the user' : _messageOf(err));
    } finally {
      final left = (_gated[app.id] ?? 1) - 1;
      if (left <= 0) {
        _gated.remove(app.id);
      } else {
        _gated[app.id] = left;
      }
      _changed();
    }
    return c.callAppTool(app.server, name, args, signal: signal);
  }

  Future<bool> openLink(McpAppRef app, AppLink link, {AbortSignal? signal}) => _ask(
    (id) => AppRequestView(id: id, appId: app.id, server: app.server, kind: 'link', link: link),
    appId: app.id,
    signal: signal,
  );

  Future<bool> message(McpAppRef app, String text, {AbortSignal? signal}) => _ask(
    (id) => AppRequestView(id: id, appId: app.id, server: app.server, kind: 'message', text: text),
    appId: app.id,
    signal: signal,
  );

  /// An app's `ui/download-file` (checked by the bridge): a linked file read from the app's OWN
  /// server through the connection - never fetched - and put to the person.
  Future<bool> downloadFile(McpAppRef app, AppDownload file, {AbortSignal? signal}) async {
    if (saveFile == null) throw _refused('This host does not save files');
    final c = connectionOf(app.server);
    if (file.kind == 'link' && c == null) {
      throw _refused('The server “${app.server}” is not connected');
    }
    final ready = await resolveAppDownload(
      file,
      app.server,
      c == null
          ? null
          : (server, uri, maxBytes) async {
              final r = await c.readResource(server, uri, signal: signal, maxBytes: maxBytes);
              return (mimeType: r.mimeType, bytes: r.bytes);
            },
    );
    return _ask(
      (id) => AppRequestView(
        id: id,
        appId: app.id,
        server: app.server,
        kind: 'download',
        download: AppDownloadView(
          name: ready.name,
          mimeType: ready.mimeType,
          size: ready.bytes.length,
          source: ready.source,
        ),
      ),
      appId: app.id,
      signal: signal,
      file: ready,
    );
  }

  /// An app's `sampling/createMessage`: the agent's model answers it after the person said yes.
  Future<Object?> sample(McpAppRef app, Map<String, Object?> params, {AbortSignal? signal}) async {
    final fn = sampler;
    if (fn == null) throw _refused('This host cannot answer sampling requests');
    final key = '${app.server}\u0000${app.resourceUri}';
    try {
      return await fn(
        server: app.server,
        resourceUri: app.resourceUri,
        params: params,
        approve: (view) => _samplingAllowed.contains(key)
            ? Future.value(true)
            : _ask(
                (id) => AppRequestView(
                  id: id,
                  appId: app.id,
                  server: app.server,
                  kind: 'sampling',
                  sampling: view,
                ),
                appId: app.id,
                signal: signal,
                appKey: key,
              ),
        signal: signal,
      );
    } catch (err) {
      throw appSamplingErrorOf(err);
    }
  }

  List<Map<String, Object?>> _approvalsOf(McpAppRef app) => [
    for (final a in _approvals)
      if (isApprovalOfApp(a, app) &&
          ((a['app'] as Map?)?['frame'] != null || (_gated[app.id] ?? 0) > 0))
        a,
  ];

  /// Whether the app has something waiting for the person.
  bool isWaiting(McpAppRef app) =>
      _requests.any((r) => r.appId == app.id) || _approvalsOf(app).isNotEmpty;

  /// What this app waits for: its tool calls' consent requests and its other requests.
  ({List<Map<String, Object?>> approvals, List<AppRequestView> requests}) pendingFor(
    McpAppRef app,
  ) => (
    approvals: _approvalsOf(app),
    requests: [
      for (final r in _requests)
        if (r.appId == app.id) r,
    ],
  );
}

String _messageOf(Object err) {
  try {
    final dynamic d = err;
    final m = d.message;
    if (m is String) return m;
  } catch (_) {}
  return '$err';
}
