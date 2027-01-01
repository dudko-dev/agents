// Remote MCP servers over Streamable HTTP as the agent's tools (`mcp/http.ts`'s
// `connectMcpHttp`): servers connect concurrently, each under its own deadline; every tool of
// `tools/list` (all pages, up to [maxToolListPages]) is mounted as `server__tool` (sanitized,
// at most 64 characters, `_2`… on a clash - never dropped silently, never another server's key);
// `readOnlyHint` passes the consent gate in 'ask-writes'; a result that breaks its tool's
// `outputSchema` is passed on with a note; an `isError` result is a failed call; structured
// content reaches the model once. `refreshServer` re-lists one server in place; `close` ends
// every stream and session.

import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;

import 'package:http/http.dart' as http;

import '../abort.dart';
import '../json.dart' show asJson;
import '../tools/schema.dart';
import '../tools/tool.dart';
import '../tools/wrap.dart' show ToolRunContext, subagentCallOf, toolRunContextOf;
import '../events.dart' show JsonAgentEvent;
import 'elicitation.dart';
import 'apps.dart';
import 'listen.dart';
import 'oauth.dart';
import 'shared.dart';
import 'skills.dart';
import 'skills_client.dart';
import 'sse_reconnect.dart';
import 'transport.dart';

/// One server of [connectMcpHttp].
class McpHttpServerConfig {
  const McpHttpServerConfig({
    required this.url,
    this.headers,
    this.getHeaders,
    this.authProvider,
    this.connectTimeoutMs,
    this.requestTimeoutMs,
    this.protocol,
    this.transport,
    this.skills,
    this.apps,
    this.reconnection,
  });

  final String url;

  /// Static headers (a token you already hold). Keep a secret one in a vault and pass it here.
  final Map<String, String>? headers;

  /// Headers made at connect time (a rotating bearer). Not with [headers].
  final FutureOr<Map<String, String>> Function()? getHeaders;

  /// OAuth 2.1 (see `oauth.dart`): its token is sent, refreshed on a 401 and before the connect
  /// when it has expired; when a person must sign in, the server reports `needsAuthorization`.
  /// Or the enterprise-managed [McpEnterpriseOAuthProvider] (ID-JAG, no human step): its
  /// extension is declared, the token is got before the connect when there is none and again on
  /// a 401, and a refusal by the IdP or the authorization server fails the server with the error
  /// that names who refused.
  final McpAuthProvider? authProvider;

  /// Give up on this server after this many ms of connect + listing.
  final int? connectTimeoutMs;

  /// The deadline of one request (default 60 s, the SDK's).
  final int? requestTimeoutMs;

  /// `legacy` (default), `auto` or `modern` (see `shared.dart`).
  final String? protocol;

  /// `streamable-http` (default) or `sse`, the deprecated HTTP+SSE transport of 2024-11-05 (a GET
  /// stream that names where to POST) for a server that has not moved on. The same headers,
  /// `getHeaders` and `authProvider`; the 2025 revisions only, so [protocol] must be absent or
  /// `legacy`.
  final String? transport;

  /// EXPERIMENTAL (the Skills extension is Beta): load the skills this server serves
  /// (`io.modelcontextprotocol/skills`) into the agent's skills catalog, as `<server>/<skill>`.
  /// `true`, or [McpSkillsOptions] (`consent`, `dynamic`); off by default - then the extension is
  /// not declared and nothing of it is sent. Needs the 2026-07-28 revision ([protocol] `auto` or
  /// `modern`). The skills come with the server's tools (each mounted tool carries them), so
  /// merging `tools` into the agent's config is all a host does. Third-party text: knowledge only.
  final Object? skills;

  /// MCP Apps for THIS server, over the connection's `apps`: `false` keeps its apps off while other
  /// servers' are shown (nothing declared, no app read, no `mcp.app` event, a tool for its app only
  /// not mounted); `true` turns them on for this server alone. Left out, the connection's decides.
  final bool? apps;

  /// The reconnect backoff, over the defaults (1 s, x1.5, at most 30 s, 5 attempts): for
  /// Streamable HTTP the resumption of the server's GET stream; for `transport: 'sse'` a dropped
  /// stream opened again - a NEW session (the handshake and the listing again), the mounted names
  /// kept, `onToolsChanged` when the listing differs, calls in flight failed (never sent again),
  /// calls made meanwhile waiting at most the connect deadline, and after the last attempt every
  /// call failed ([McpSseUnavailableError]) until the host connects the server again.
  final McpReconnectionOptions? reconnection;
}

/// A mounted tool, for a catalogue.
class McpCatalogEntry {
  const McpCatalogEntry({
    required this.name,
    required this.description,
    required this.server,
    this.readOnly = false,
    this.app,
  });
  final String name;
  final String description;
  final String server;
  final bool readOnly;

  /// With `apps`: the MCP App (`ui://…`) the tool declares. Its results then come with an
  /// `mcp.app` event, and the host can show the app (`ConnectedMcp.apps`).
  final String? app;

  Map<String, Object?> toJson() => {
    'name': name,
    'description': description,
    'server': server,
    if (readOnly) 'readOnly': true,
    'app': ?app,
  };
}

/// A tool a server listed, as a host may show it (`McpListedTool`): every tool of `tools/list`,
/// mounted or not. Its text is the server's: show it as text.
class McpListedTool {
  McpListedTool({
    required this.server,
    required this.name,
    required this.key,
    required this.mounted,
    this.title,
    required this.description,
    required this.readOnly,
    required this.destructive,
    this.app,
    this.visibility,
  });
  final String server;
  final String name;

  /// The name the consent rules match: the key it is mounted under, or one of its own.
  String key;
  bool mounted;
  final String? title;
  final String description;
  final bool readOnly;

  /// MCP's reading of `destructiveHint`: true for a tool that is not read-only unless the server
  /// says `false`.
  final bool destructive;

  /// The MCP App (`ui://…`) it declares in `_meta.ui`, read for this description whatever the
  /// server's apps mode.
  final String? app;

  /// `_meta.ui.visibility` (the default both when absent), with [app] only.
  final List<String>? visibility;

  /// An app of the server may call it (`ConnectedMcp.apps.appTool` answers for it).
  bool appCallable = false;

  Map<String, Object?> toJson() => {
    'server': server,
    'name': name,
    'key': key,
    'mounted': mounted,
    'title': ?title,
    'description': description,
    'readOnly': readOnly,
    'destructive': destructive,
    'app': ?app,
    'visibility': ?visibility,
    'appCallable': appCallable,
  };
}

/// One server's connect outcome.
class McpServerResult {
  const McpServerResult({
    required this.name,
    required this.connected,
    this.error,
    this.needsAuthorization = false,
  });
  final String name;
  final bool connected;
  final String? error;

  /// The server demands OAuth and there is no usable token: the provider's `authorizationUrl`
  /// holds the page to send the person to; connect again once they are back.
  final bool needsAuthorization;

  Map<String, Object?> toJson() => {
    'name': name,
    'connected': connected,
    'error': ?error,
    if (needsAuthorization) 'needsAuthorization': true,
  };
}

/// What [connectMcpHttp] answers.
class ConnectedMcp {
  ConnectedMcp._({
    required this.tools,
    required this.catalog,
    required this.listed,
    required this.results,
    required this.instructions,
    required this.protocols,
    required Future<void> Function(String name) refresh,
    required Future<void> Function() close,
    this.apps,
  }) : _refresh = refresh,
       _close = close;

  /// MCP Apps, present only on a connection made with `apps`: read an app's HTML and make the
  /// tool calls an app asks for.
  final McpAppsConnection? apps;

  /// The tools, keyed `server__tool`, to merge into the agent's `tools`. Rewritten in place by
  /// [refreshServer].
  final ToolSet tools;
  final List<McpCatalogEntry> catalog;
  final List<McpListedTool> listed;
  final List<McpServerResult> results;
  final List<McpServerInstructions> instructions;
  final List<McpServerProtocol> protocols;
  final Future<void> Function(String name) _refresh;
  final Future<void> Function() _close;

  /// Re-list one server's tools and rewrite its entries in [tools] / [catalog] / [listed].
  Future<void> refreshServer(String name) => _refresh(name);

  /// Close every connection.
  Future<void> close() => _close();
}

/// The host's side of MCP Apps for one connection (`apps`). Every call names the server: an app
/// may read and call only what its own server declared.
///
/// - [readUiResource] reads an app's document with `resources/read` - only a `ui://` URI that a
///   tool of THAT server declares in its current listing, from that server and nowhere else;
///   checked (MIME type, size, URI) and cached per connection.
/// - [appTool] is a server's tool an app may call: listed, with `visibility` including `app`.
/// - [readResource] reads a resource of that server for a file its app asks the host to save.
/// - [callAppTool] sends that tool call and returns the raw result for the app. It does NOT ask
///   the user: a host calls it only after its consent (`Agent.approveAppToolCall`).
class McpAppsConnection {
  McpAppsConnection({
    required this.readUiResource,
    required this.appTool,
    required this.readResource,
    required this.callAppTool,
  });
  final Future<McpAppResource> Function(String server, String uri, {AbortSignal? signal})
  readUiResource;
  final McpAppTool? Function(String server, String name) appTool;
  final Future<McpAppDownloadResource> Function(
    String server,
    String uri, {
    AbortSignal? signal,
    int? maxBytes,
  })
  readResource;
  final Future<Map<String, Object?>> Function(
    String server,
    String name,
    Map<String, Object?> args, {
    AbortSignal? signal,
  })
  callAppTool;
}

var _serverIdSeq = 0;

String _newServerId() {
  _serverIdSeq += 1;
  final r = math.Random.secure();
  return 'mcp-server-${List.generate(8, (_) => r.nextInt(256).toRadixString(16).padLeft(2, '0')).join()}-$_serverIdSeq';
}

/// Options of [connectMcpHttp].
class ConnectMcpOptions {
  const ConnectMcpOptions({
    this.clientName,
    this.clientVersion,
    this.onLog,
    this.onToolsChanged,
    this.connectTimeoutMs,
    this.httpClient,
    this.onElicitation,
    this.elicitation,
    this.apps,
  });
  final String? clientName;
  final String? clientVersion;
  final void Function(String level, String message)? onLog;

  /// A server announced a tool list change (`notifications/tools/list_changed`; on 2026-07-28
  /// over a `subscriptions/listen` stream opened only when this is given). Call
  /// `refreshServer(name)` where no run reads `tools`.
  final void Function(String server)? onToolsChanged;

  /// Per-server deadline for connect + listing (default 30 000 ms).
  final int? connectTimeoutMs;
  final http.Client? httpClient;

  /// MCP elicitation: a server may ask the user for input in the middle of a tool call (a form,
  /// or - with `elicitation.url` - a link), and this callback answers. The HOST decides, never
  /// the model: the question is not shown to the model, the answer goes only to the server that
  /// asked. Without it the capability is not declared and a server cannot ask. Inside a run the
  /// events `mcp.elicitation-requested` / `mcp.elicitation-answered` are emitted (the answered one
  /// never carries a value). On the 2025 revisions a server's calls run one at a time.
  final McpElicitationHandler? onElicitation;

  /// Its settings: `timeoutMs` (300 000), `maxPerToolCall` (5), `maxPerRun` (20), `url`,
  /// `subagents`.
  final McpElicitationOptions? elicitation;

  /// MCP Apps (the `io.modelcontextprotocol/ui` extension): declare it in the handshake, read each
  /// tool's `_meta.ui`, emit an `mcp.app` event in a run when such a tool returns, and give the host
  /// `ConnectedMcp.apps` to read the app and make the calls it asks for. A tool whose `visibility`
  /// leaves out `model` is then not mounted. Off by default: the wire is unchanged.
  final bool? apps;
}

/// Hard stop for a server whose pagination never ends.
const maxToolListPages = 100;

const _maxToolNameLength = 64;
const _outputSchemaErrorMaxChars = 200;

String _sanitize(String s) => s.replaceAll(RegExp(r'[^a-zA-Z0-9_-]'), '_');

String _numbered(String key, int n) {
  final max = key.length > _maxToolNameLength ? key.length : _maxToolNameLength;
  final suffix = '_$n';
  final cut = max - suffix.length;
  return (key.length > cut ? key.substring(0, cut) : key) + suffix;
}

/// The key a tool of [server] is mounted under, and a rule or a person's choice about it is filed
/// under: `<server>__<tool>`, every character but letters, digits, `_` and `-` as `_`. [nth] above
/// 1: the key of the nth name of the server that comes out the same (`…_2`, cut to fit), in the
/// order the server lists them.
String mcpToolKey(String server, String tool, {int nth = 1}) {
  final key = '${_sanitize(server)}__${_sanitize(tool)}';
  return nth > 1 ? _numbered(key, nth) : key;
}

String _uniqueKey(String base, bool Function(String key) taken) {
  if (!taken(base)) return base;
  for (var n = 2; n < 100; n++) {
    final candidate = _numbered(base, n);
    if (!taken(candidate)) return candidate;
  }
  return '';
}

/// Every tool of a server, following `nextCursor` (up to [maxToolListPages]; a repeated cursor
/// ends the walk).
Future<List<Map<String, Object?>>> listAllTools(
  McpTransport transport, [
  void Function()? onTruncated,
]) async {
  final all = <Map<String, Object?>>[];
  String? cursor;
  final seen = <String>{};
  for (var page = 0; page < maxToolListPages; page++) {
    final res = await transport.request('tools/list', cursor != null ? {'cursor': cursor} : null);
    final tools = res['tools'];
    if (tools is List) {
      for (final t in tools) {
        if (t is Map && t['name'] is String) all.add(t.cast<String, Object?>());
      }
    }
    final next = res['nextCursor'];
    if (next is! String || next.isEmpty || !seen.add(next)) return all;
    cursor = next;
  }
  onTruncated?.call();
  return all;
}

/// Why a result does not follow its tool's `outputSchema`, or null when it does (the SDK's rule
/// and wording; an `isError` result is not checked).
String? outputSchemaViolation(
  String toolName,
  Map<String, Object?> result,
  Map<String, Object?> schema,
) {
  if (result['isError'] == true) return null;
  final structured = result['structuredContent'];
  if (structured == null) {
    return 'Tool $toolName has an output schema but did not return structured content';
  }
  final problem = validateJsonSchema(schema, structured);
  return problem == null
      ? null
      : "Structured content does not match the tool's output schema: $problem";
}

class _ServerConnect {
  _ServerConnect(this.name);
  final String name;
  McpTransport? transport;
  String? instructions;
  McpServerProtocol? protocol;
  List<Map<String, Object?>>? listed;
  McpListenSupervisor? listener;
  McpSkillCatalog? skills;
  String? error;
  bool needsAuthorization = false;
}

/// Connect to HTTP MCP servers and mount their tools. The outcome is in declaration order,
/// whatever order the servers answer in.
Future<ConnectedMcp> connectMcpHttp(
  Map<String, McpHttpServerConfig> servers, [
  ConnectMcpOptions opts = const ConnectMcpOptions(),
]) async {
  void log(String level, String message) => opts.onLog?.call(level, message);
  final ownClient = opts.httpClient == null;
  final client = opts.httpClient ?? http.Client();
  final transports = <String, McpTransport>{};
  final tools = <String, AgentTool>{};
  final catalog = <McpCatalogEntry>[];
  final listed = <McpListedTool>[];
  final results = <McpServerResult>[];
  final instructions = <McpServerInstructions>[];
  final instructionsOf = <String, String>{};
  final protocols = <McpServerProtocol>[];
  final listeners = <String, McpListenSupervisor>{};
  final mountedKeys = <String, List<String>>{};
  // Read first: a setting that is not a usable number is a configuration error.
  final elicitationOptions = resolveMcpElicitationOptions(opts.elicitation);
  final handler = opts.onElicitation;
  final sessions = <String, McpElicitationSession>{};
  McpElicitationSession? sessionOf(String name) => handler == null
      ? null
      : sessions.putIfAbsent(
          name,
          () => McpElicitationSession(
            name,
            McpElicitationDeps(handler: handler, options: elicitationOptions, log: log),
          ),
        );
  final unmountedKeys = <String, Set<String>>{};
  // server name -> its skills (`skills: true`, 2026-07-28, the server offers the extension).
  final skillCatalogs = <String, McpSkillCatalog>{};
  // MCP Apps (`apps`): per server, the tools as an app sees them (every listed tool, by its own
  // name) and the app documents read so far (a failed read is not kept). Each server has a mode
  // of its own (`McpHttpServerConfig.apps` over `ConnectMcpOptions.apps`).
  final appsModes = {
    for (final e in servers.entries) e.key: mcpAppsModeOf(e.value.apps, opts.apps),
  };
  final appsOn = appsModes.values.contains('on');
  final appToolsOf = <String, Map<String, McpAppTool>>{};
  final appResources = <String, Map<String, Future<McpAppResource>>>{};
  // Per server, this connection's identity (`McpAppTool.serverId`): opaque, made here, so that an
  // app's "always allow" never passes to another connection under the same name.
  final serverIds = <String, String>{};
  String serverIdOf(String name) => serverIds.putIfAbsent(name, _newServerId);
  var appEventSeq = 0;

  // HTTP+SSE (`transport: 'sse'`): per connected server, what opens a dropped stream again
  // (`sse_reconnect.dart`), and the listing its tools were mounted from - a reconnection that lists
  // something else is announced as a list change.
  final reconnectors = <String, McpSseReconnector>{};
  final mountedListings = <String, String>{};
  var closed = false;
  int waitMsOf(String name) => servers[name]?.connectTimeoutMs ?? opts.connectTimeoutMs ?? 30000;
  // A drop of the current transport's stream; a stale one's (a connect that failed, one already
  // replaced) is nobody's business. The connector is told first (it counts the drop), then the
  // transport is closed.
  void onSseDrop(String name, McpTransport t, String why) {
    if (!closed && identical(transports[name], t)) reconnectors[name]?.dropped(why);
    unawaited(t.close().catchError((_) {}));
  }

  Future<_ServerConnect> open(String name, McpHttpServerConfig cfg) async {
    final out = _ServerConnect(name);
    McpTransport? transport;
    var timedOut = false;
    final timeoutMs = cfg.connectTimeoutMs ?? opts.connectTimeoutMs ?? 30000;
    Future<_ServerConnect> attempt() async {
      final mode = mcpProtocolMode(cfg.protocol, name);
      final httpTransport = mcpHttpTransportOf(cfg.transport, mode, name);
      // `skills: true` (experimental): the Skills extension is written against 2026-07-28, so it
      // is declared only where that revision may be spoken.
      final skillsSetting = mcpSkillsSettingOf(cfg.skills, name);
      final skillsWanted = skillsSetting.on && mode != 'legacy';
      final appsOn = mcpAppsModeOf(cfg.apps, opts.apps) == 'on';
      if (skillsSetting.on && mode == 'legacy') {
        log(
          'warn',
          "[mcp] $name: skills: true needs protocol 'auto' or 'modern' (the Skills extension is written against 2026-07-28); no skills are requested",
        );
      }
      if (cfg.headers != null && cfg.getHeaders != null) {
        throw ArgumentError('MCP server "$name": specify either headers or getHeaders, not both');
      }
      final headers = cfg.getHeaders != null ? await cfg.getHeaders!() : cfg.headers;
      McpTransportAuth? auth;
      final provider = cfg.authProvider;
      if (provider != null) {
        if (headers != null && headers.keys.any((k) => k.toLowerCase() == 'authorization')) {
          log(
            'warn',
            '[mcp] $name: an explicit Authorization header shadows the OAuth token from authProvider',
          );
        }
        assertSecureOAuthUrl(cfg.url, name);
        if (provider is McpEnterpriseOAuthProvider) {
          // No human step and no refresh token (the ID-JAG replaces it): get the token now. A
          // refusal by the IdP or the authorization server is final - asking again through the
          // 401 path would only repeat the exchange - so it fails this server with the error that
          // names who refused. Only a discovery failure is left to the transport: the server's
          // 401 may say where its metadata lives, or it may need no authorization at all.
          if (await provider.isAccessTokenExpired()) {
            try {
              await provider.authorize(client: client, onLog: opts.onLog);
            } on EnterpriseOAuthError catch (e) {
              if (e.hop != 'discovery') rethrow;
              log('info', '[mcp] $name: ${e.message}; continuing');
            }
          }
          auth = McpEnterpriseTransportAuth(provider, client, opts.onLog);
        } else if (provider is McpOAuthProvider) {
          // Read before the expiry check: a refresh made meanwhile then shows as a change.
          final held = await provider.tokens();
          if (await provider.isAccessTokenExpired() && held?['refresh_token'] is String) {
            try {
              final r = await mcpAuth(
                provider,
                client: client,
                refreshOnly: true,
                staleToken: '${held!['access_token'] ?? ''}',
              );
              if (r != 'AUTHORIZED') {
                log(
                  'info',
                  '[mcp] $name: the stored token could not be refreshed; a new authorization is needed',
                );
              }
            } catch (e) {
              log(
                'info',
                '[mcp] $name: proactive token refresh failed (${errorMessage(e)}); continuing',
              );
            }
          }
        }
        if (provider is McpOAuthProvider) auth = McpOAuthTransportAuth(provider, client);
      }
      final t = McpTransport(
        url: Uri.parse(cfg.url),
        client: client,
        headers: {
          // An explicit Authorization header is the host's choice; the OAuth one is set per
          // request, so it is left out here when a provider is given.
          for (final e in (headers ?? const <String, String>{}).entries)
            if (provider == null || e.key.toLowerCase() != 'authorization') e.key: e.value,
        },
        auth: auth,
        clientInfo: {
          'name': opts.clientName ?? 'agent-dart',
          'version': opts.clientVersion ?? '0.0.0',
        },
        // Elicitation is declared only with a handler: without one a server cannot ask.
        capabilities: {
          if (sessionOf(name) != null) 'elicitation': sessionOf(name)!.capability,
          if (provider is McpEnterpriseOAuthProvider || skillsWanted || appsOn)
            'extensions': {
              if (provider is McpEnterpriseOAuthProvider) provider.extension: {},
              // MCP Apps: declared only where they are on for this server.
              if (appsOn)
                mcpAppsExtension: {
                  'mimeTypes': [mcpAppMimeType],
                },
              if (skillsWanted) mcpSkillsExtension: {},
            },
        },
        requestTimeoutMs: cfg.requestTimeoutMs ?? mcpDefaultRequestTimeoutMs,
        log: (level, message) => log(level, '[mcp] $name: $message'),
        sse: httpTransport == 'sse',
        reconnection: mcpSseReconnectionOf(cfg.reconnection),
      );
      t.onSseDropped = (why) => onSseDrop(name, t, why);
      transport = t;
      if (timedOut) unawaited(t.close());
      final session = sessionOf(name);
      // 2025 revisions: the server's question is a request of its own.
      if (session != null) {
        t.onRequest = (method, params) async {
          if (method != 'elicitation/create') throw McpRpcError(-32601, 'Method not found');
          return session.onRequest(params);
        };
      }
      var probeBlocked = false;
      final hs = await t.connect(mode, onProbeBlocked: () => probeBlocked = true);
      if (mode != 'legacy') {
        log(
          'info',
          '[mcp] $name: protocol ${hs.version} (${hs.era == 'modern' ? 'modern: stateless, no session' : 'legacy: the initialize handshake'}; configured \'$mode\')',
        );
        if (hs.era == 'legacy' && probeBlocked) {
          log(
            'warn',
            '[mcp] $name: the version probe (server/discover) was blocked before it reached the server, so the connection uses ${hs.version}',
          );
        }
      }
      // `skills: true`: only on 2026-07-28, and only from a server that declares it. Listed here;
      // nothing of a skill is read yet.
      McpSkillCatalog? skills;
      if (skillsWanted) {
        if (hs.era != 'modern') {
          log(
            'info',
            '[mcp] $name: skills: true, but the connection uses ${hs.version} - the Skills extension needs 2026-07-28; no skills',
          );
        } else if (mcpSkillsCapabilityOf(hs.capabilities) == null) {
          log('info', '[mcp] $name: the server does not offer skills ($mcpSkillsExtension)');
        } else {
          final notifySkills = opts.onToolsChanged;
          skills = McpSkillCatalog(
            name,
            McpSkillsClient(t, hs.capabilities),
            log,
            consent: skillsSetting.consent,
            dynamic: skillsSetting.dynamic,
            // A directory read that shows a skill changed is announced as a list change is.
            onChanged: notifySkills == null ? null : () => notifySkills(name),
            codeOf: (err) => err is McpRpcError ? err.code : null,
          );
          await skills.refresh();
        }
      }
      out.skills = skills;
      // Subscribe before the first list: a change in between is not lost.
      final notify = opts.onToolsChanged;
      if (notify != null) {
        void announce() => notify(name);
        t.onNotification = (method, _) {
          if (method == 'notifications/tools/list_changed') announce();
          // A change of the server's skills is a resource list change: the refresh re-lists both.
          if (skills != null && method == 'notifications/resources/list_changed') announce();
        };
        if (hs.era == 'modern') {
          final tc = hs.capabilities['tools'];
          final rc = hs.capabilities['resources'];
          final resources = skills != null && rc is Map && rc['listChanged'] == true;
          if (tc is Map && tc['listChanged'] == true) {
            final l = McpListenSupervisor(
              server: name,
              listen: (signal) => t.listen({
                'toolsListChanged': true,
                if (resources) 'resourcesListChanged': true,
              }, signal: signal),
              log: log,
              onResubscribed: announce,
            );
            out.listener = l;
            if (timedOut) l.stop();
            await l.start();
          } else {
            log('info', '[mcp] $name: the server does not announce tool list changes');
          }
        } else {
          t.openNoticeStream();
        }
      }
      out.listed = await listAllTools(t, () => _warnTruncated(log, name));
      out.transport = t;
      out.instructions = cleanMcpInstructions(hs.instructions);
      out.protocol = McpServerProtocol(server: name, version: hs.version, era: hs.era);
      return out;
    }

    try {
      return await attempt().timeout(
        Duration(milliseconds: timeoutMs),
        onTimeout: () {
          timedOut = true;
          throw TimeoutException('connect timed out after $timeoutMs ms');
        },
      );
    } catch (err) {
      out.listener?.stop();
      if (transport != null) await transport!.close().catchError((_) {});
      out.transport = null;
      out.needsAuthorization = err is McpUnauthorizedError;
      out.error = err is TimeoutException
          ? 'connect timed out after $timeoutMs ms'
          : errorMessage(err);
      log(
        'error',
        out.needsAuthorization
            ? '[mcp] $name: authorization required - send the user to the provider\'s authorizationUrl'
            : '[mcp] $name: failed to connect - ${out.error}',
      );
      return out;
    }
  }

  Future<Map<String, Object?>> callTool(
    String server,
    McpTransport transport,
    String key,
    String toolName,
    Map<String, Object?> args,
    ToolCallOptions? options,
  ) async {
    final run = options?.agentRun is ToolRunContext ? options!.agentRun as ToolRunContext : null;
    final signal = options?.abortSignal ?? run?.signal;
    final session = sessionOf(server);
    // HTTP+SSE: wait while the server reconnects; a drop while this call is in flight fails it -
    // never sent again.
    final reconnector = reconnectors[server];
    if (reconnector != null) {
      await reconnector.ready(waitMsOf(server), signal);
      transport = transports[server] ?? transport;
    }
    final drops = reconnector?.drops;
    try {
      if (session != null) {
        // The server may ask the user something during this call; the session answers it and
        // keeps the caps (see elicitation.dart).
        final step = run?.step;
        // A worker subagent's host tool comes without a run: the mark says whose call it is.
        final marked = options == null ? null : subagentCallOf(options);
        final emit = run?.emit ?? marked?.emit;
        // A call a helper or a subagent makes says so: one of them may ask the user only where
        // the connection lets it (`elicitation.subagents`).
        final helper =
            run?.subagent ??
            run?.delegated ??
            (marked == null ? null : (id: marked.id, depth: marked.depth));
        // One count per run the host started.
        final counter = marked?.elicitations ?? run?.elicitations;
        return await session.call(
          transport.era,
          McpElicitationCallInfo(
            tool: key,
            toolName: toolName,
            signal: signal,
            emit: emit == null
                ? null
                : (event) => emit(
                    JsonAgentEvent(
                      event['type'] == 'mcp.elicitation-requested' && step != null
                          ? {...event, 'step': step.toJson()}
                          : event,
                    ),
                  ),
            runId: run?.runId,
            subagent: helper,
            run: counter == null ? null : (get: () => counter.count, add: () => counter.count++),
            pause: run?.clock?.pause ?? marked?.pause,
            runKey: run?.runKey ?? marked?.runKey,
            sessionId: run?.sessionId ?? marked?.sessionId,
            holdForTurn: run?.holdForTurn ?? marked?.holdForTurn,
            // A call that waits behind another run's says so on its own run's events.
            onWait: emit == null
                ? null
                : (id, holderSessionId) {
                    emit(
                      JsonAgentEvent({
                        'type': 'mcp.call-waiting',
                        'id': id,
                        'server': server,
                        'tool': key,
                        'holderSessionId': ?holderSessionId,
                        'step': ?step?.toJson(),
                        if (helper != null) 'subagent': {'id': helper.id, 'depth': helper.depth},
                      }),
                    );
                    return () => emit(
                      JsonAgentEvent({
                        'type': 'mcp.call-resumed',
                        'id': id,
                        'server': server,
                        'tool': key,
                      }),
                    );
                  },
          ),
          (leg) => transport.request(
            'tools/call',
            {'name': toolName, 'arguments': args, ...?leg.retry},
            signal: leg.signal,
            // The session keeps the call's own pausable clock (2025): the request waits for it.
            timeoutMs: leg.ownTimeout ? mcpElicitationTimeoutMaxMs : null,
            allowInputRequired: transport.era == 'modern',
          ),
        );
      }
      return await transport.request('tools/call', {
        'name': toolName,
        'arguments': args,
      }, signal: signal);
    } on McpInputRequiredError {
      throw StateError(mcpInputRequiredMessage(toolName));
    } catch (_) {
      if (reconnector != null && reconnector.drops != drops) {
        throw McpSseUnavailableError(server, 'dropped', tool: toolName);
      }
      rethrow;
    }
  }

  void mount(String name, McpTransport transport, List<Map<String, Object?>> descriptors) {
    mountedListings[name] = jsonEncode(descriptors);
    for (final k in mountedKeys[name] ?? const <String>[]) {
      tools.remove(k);
    }
    catalog.removeWhere((e) => e.server == name);
    listed.removeWhere((e) => e.server == name);
    final keys = <String>[];
    bool takenByOthers(String key) {
      for (final e in unmountedKeys.entries) {
        if (e.key != name && e.value.contains(key)) return true;
      }
      return false;
    }

    final unmounted = <({McpListedTool entry, String prefixed, McpAppTool? app})>[];
    final appTools = <String, McpAppTool>{};
    final appsMode = appsModes[name] ?? 'off';
    var mounted = 0;
    for (final t in descriptors) {
      final toolName = t['name'] as String;
      final prefixed = mcpToolKey(name, toolName);
      final annotations = t['annotations'] is Map ? t['annotations'] as Map : const {};
      final readOnly = annotations['readOnlyHint'] == true;
      final titled = t['title'] is String ? t['title'] as String : annotations['title'];
      final description = t['description'] is String ? t['description'] as String : '';
      final declared = mcpAppToolMeta(t);
      final entry = McpListedTool(
        server: name,
        name: toolName,
        key: prefixed,
        mounted: false,
        title: titled is String && titled.isNotEmpty ? titled : null,
        description: description,
        readOnly: readOnly,
        destructive: !readOnly && annotations['destructiveHint'] != false,
        app: declared.resourceUri,
        visibility: declared.resourceUri != null ? declared.visibility : null,
      );
      listed.add(entry);
      // MCP Apps: read only with apps on for this server - or declined, for `visibility` alone. A
      // tool for its app only is not the model's either way.
      final ui = appsMode != 'off' ? declared : null;
      if (appsMode == 'on' && ui?.refusedUri != null) {
        log(
          'warn',
          '[mcp] $name: tool "$toolName" declares an app that is not a ui:// URI (${ui!.refusedUri}); ignored',
        );
      }
      if (ui != null && !ui.visibility.contains('model')) {
        if (appsMode == 'declined') {
          log(
            'info',
            '[mcp] $name: tool "$toolName" is for its app only, and apps are off for this server; not mounted',
          );
          unmounted.add((entry: entry, prefixed: prefixed, app: null));
          continue;
        }
        unmounted.add((
          entry: entry,
          prefixed: prefixed,
          app: ui.visibility.contains('app')
              ? McpAppTool(
                  name: toolName,
                  key: '',
                  description: description,
                  inputSchema: t['inputSchema'],
                  readOnly: readOnly,
                  visibility: ui.visibility,
                  resourceUri: ui.resourceUri,
                  serverId: serverIdOf(name),
                )
              : null,
        ));
        log('info', '[mcp] $name: tool "$toolName" is for its app only; not mounted');
        continue;
      }
      if (prefixed.length > _maxToolNameLength) {
        log(
          'warn',
          '[mcp] $name: tool "$toolName" exceeds the $_maxToolNameLength-char name limit; skipping',
        );
        unmounted.add((entry: entry, prefixed: prefixed, app: null));
        continue;
      }
      final key = _uniqueKey(prefixed, (k) => tools.containsKey(k) || takenByOthers(k));
      if (key.isEmpty) {
        log('warn', '[mcp] $name: cannot find a free name for tool "$toolName"; skipping');
        unmounted.add((entry: entry, prefixed: prefixed, app: null));
        continue;
      }
      if (key != prefixed) {
        log('warn', '[mcp] $name: tool name "$prefixed" already taken; mounted as "$key"');
      }
      entry
        ..key = key
        ..mounted = true;
      final appUri = appsMode == 'on' ? ui?.resourceUri : null;
      if (appsMode == 'on' && ui!.visibility.contains('app')) {
        entry.appCallable = true;
        appTools[toolName] = McpAppTool(
          name: toolName,
          key: key,
          description: description,
          inputSchema: t['inputSchema'],
          readOnly: readOnly,
          visibility: ui.visibility,
          resourceUri: appUri,
          serverId: serverIdOf(name),
        );
      }
      final outputSchema = t['outputSchema'] is Map
          ? (t['outputSchema'] as Map).cast<String, Object?>()
          : null;
      final inputSchema = t['inputSchema'] is Map
          ? (t['inputSchema'] as Map).cast<String, Object?>()
          : const <String, Object?>{'type': 'object', 'properties': {}};
      final tool = AgentTool(
        description: description,
        inputSchema: inputSchema,
        readOnly: readOnly,
        // The server checks its own input (the AI SDK's `jsonSchema()` has no validator).
        rawInput: true,
        execute: (input, options) async {
          final args = input is Map ? input.cast<String, Object?>() : <String, Object?>{};
          final res = await callTool(name, transport, key, toolName, args, options);
          // MCP Apps: the app of this tool can show the result. Told to the run (a UI is listening
          // there), with the call's arguments and the result the app is given - never the app
          // itself, which the host reads with `apps.readUiResource`.
          if (appUri != null) {
            final run = toolRunContextOf(options);
            if (run != null) {
              final result = mcpAppToolResultOf(res);
              appEventSeq += 1;
              run.emit(
                JsonAgentEvent({
                  'type': 'mcp.app',
                  'id':
                      'mcp-app-${DateTime.now().millisecondsSinceEpoch.toRadixString(36)}-$appEventSeq',
                  'server': name,
                  'tool': key,
                  'toolName': toolName,
                  'resourceUri': appUri,
                  'input': args,
                  'result': ?result,
                  if (run.step != null) 'step': run.step!.toJson(),
                }),
              );
            }
          }
          String? note;
          final violation = outputSchema != null
              ? outputSchemaViolation(toolName, res, outputSchema)
              : null;
          if (violation != null) {
            final v = violation.length > _outputSchemaErrorMaxChars * 10
                ? violation.substring(0, _outputSchemaErrorMaxChars * 10)
                : violation;
            note = outputSchemaNote(toolName, v);
            log(
              'warn',
              '[mcp] $key: result does not follow the declared outputSchema - $v; passed on with a note',
            );
          }
          if (res['isError'] == true) {
            final flat = flattenContent(res['content']);
            throw McpToolError(flat is String ? flat : asJson(flat));
          }
          final structured = isStructuredContent(res['structuredContent'])
              ? res['structuredContent']
              : null;
          final flat = flattenContent(
            structured != null
                ? dropStructuredDuplicates(res['content'], structured)
                : res['content'],
          );
          return withStructuredContent(flat, structured, note);
        },
      );
      // And its skills (`skills: true`): they come with its tools, like its instructions.
      markMcpTool(tool, name, instructionsOf[name], skillCatalogs[name]);
      tools[key] = tool;
      catalog.add(
        McpCatalogEntry(
          name: key,
          description: description,
          server: name,
          readOnly: readOnly,
          app: appUri,
        ),
      );
      keys.add(key);
      mounted += 1;
    }
    mountedKeys[name] = keys;
    final own = <String>{};
    unmountedKeys[name] = own;
    for (final u in unmounted) {
      final key = _uniqueKey(
        u.prefixed,
        (k) => tools.containsKey(k) || own.contains(k) || takenByOthers(k),
      );
      if (key.isEmpty) {
        if (u.app != null) {
          log(
            'warn',
            '[mcp] $name: cannot find a free name for tool "${u.entry.name}"; its app may not call it',
          );
        }
        continue;
      }
      u.entry.key = key;
      own.add(key);
      if (u.app != null) {
        u.entry.appCallable = true;
        appTools[u.app!.name] = u.app!.withKey(key);
      }
    }
    if (appsMode == 'on') {
      appToolsOf[name] = appTools;
      // A new listing may declare other apps: what was read for the old one is read again.
      appResources.remove(name);
    }
    log('info', '[mcp] $name: $mounted tools mounted');
  }

  final connects = await Future.wait([for (final e in servers.entries) open(e.key, e.value)]);
  for (final s in connects) {
    if (s.transport != null && s.skills != null) skillCatalogs[s.name] = s.skills!;
  }
  for (final s in connects) {
    final t = s.transport;
    if (t == null || s.listed == null) {
      results.add(
        McpServerResult(
          name: s.name,
          connected: false,
          error: s.error,
          needsAuthorization: s.needsAuthorization,
        ),
      );
      continue;
    }
    transports[s.name] = t;
    if (s.listener != null) listeners[s.name] = s.listener!;
    if (s.instructions != null && s.instructions!.isNotEmpty) {
      log(
        'info',
        '[mcp] ${s.name}: the server sent instructions (${s.instructions!.length} chars)',
      );
      instructions.add(McpServerInstructions(server: s.name, instructions: s.instructions!));
      instructionsOf[s.name] = s.instructions!;
    }
    if (s.protocol != null) protocols.add(s.protocol!);
    mount(s.name, t, s.listed!);
    if (t.sse) {
      final name = s.name;
      reconnectors[name] = McpSseReconnector(
        server: name,
        options: t.reconnection,
        log: log,
        reconnect: () async {
          final next = await open(name, servers[name]!);
          final nt = next.transport;
          if (nt == null || next.listed == null) {
            throw StateError(next.error ?? 'the connect failed');
          }
          if (closed || reconnectors[name]?.state != 'reconnecting') {
            // Closed (or given up on) while this attempt was on its way: nobody will use it.
            await nt.close().catchError((_) {});
            throw StateError('the connection is closed');
          }
          transports[name] = nt;
          // The mounted names stay as they are; a listing that differs is announced the way a
          // `notifications/tools/list_changed` is, and `refreshServer` mounts it.
          if (jsonEncode(next.listed) != mountedListings[name]) {
            log(
              'info',
              '[mcp] $name: the reconnected server lists other tools; announced as a change',
            );
            try {
              opts.onToolsChanged?.call(name);
            } catch (e) {
              log('warn', '[mcp] $name: the tool list change callback failed - $e');
            }
          }
        },
      );
    }
    results.add(McpServerResult(name: s.name, connected: true));
  }

  McpTransport connectedTransport(String server) {
    final t = transports[server];
    if (t == null || t.closed) throw StateError('MCP server "$server" is not connected');
    return t;
  }

  final apps = !appsOn
      ? null
      : McpAppsConnection(
          readUiResource: (server, uri, {signal}) {
            McpTransport t;
            try {
              t = connectedTransport(server);
            } catch (e) {
              return Future.error(e);
            }
            // Only an app a tool of THIS server declares: an app cannot be pointed at another
            // server's resources, nor at a resource its server did not tie to a tool.
            final declared = (appToolsOf[server]?.values ?? const <McpAppTool>[]).any(
              (a) => a.resourceUri == uri,
            );
            if (!declared) {
              return Future.error(
                StateError('no tool of MCP server "$server" declares the app $uri'),
              );
            }
            final cache = appResources.putIfAbsent(server, () => {});
            final cached = cache[uri];
            if (cached != null) return cached;
            final reading = t.request('resources/read', {'uri': uri}, signal: signal).then((
              result,
            ) {
              final resource = mcpAppResourceOf(server, uri, result);
              // The audit trail the specification asks a host for: what the app may reach.
              log('info', '[mcp] $server: app $uri - ${describeMcpAppPolicy(resource)}');
              return resource;
            });
            // A failed read is not kept: the next one asks again.
            reading.then<void>(
              (_) {},
              onError: (Object _) {
                if (appResources[server]?[uri] == reading) cache.remove(uri);
              },
            );
            cache[uri] = reading;
            return reading;
          },
          appTool: (server, toolName) => appToolsOf[server]?[toolName],
          readResource: (server, uri, {signal, maxBytes}) async {
            final t = connectedTransport(server);
            // Only a server whose apps are on: a declined one's app never runs here.
            if (!appToolsOf.containsKey(server)) {
              throw StateError('MCP Apps are off for the MCP server "$server"');
            }
            if (uri.isEmpty ||
                uri.length > 2048 ||
                RegExp(r'[\u0000-\u001f\u007f\s]').hasMatch(uri)) {
              throw ArgumentError('a resource URI is one line of at most 2048 characters');
            }
            log(
              'info',
              '[mcp] $server: an app\'s download reads ${uri.length > 200 ? uri.substring(0, 200) : uri}',
            );
            final result = await t.request('resources/read', {'uri': uri}, signal: signal);
            return mcpAppDownloadOf(uri, result, maxBytes ?? mcpAppMaxDownloadBytes);
          },
          callAppTool: (server, toolName, args, {signal}) async {
            final t = connectedTransport(server);
            final tool = appToolsOf[server]?[toolName];
            // A call from an app to a tool whose visibility leaves out 'app' (or that its server
            // does not list) is refused, and never reaches the server.
            if (tool == null) {
              throw StateError('MCP server "$server" has no tool "$toolName" that an app may call');
            }
            log('info', '[mcp] $server: an app called $toolName');
            final res = await callTool(
              server,
              t,
              tool.key,
              toolName,
              args,
              ToolCallOptions(toolCallId: 'app', abortSignal: signal),
            );
            return mcpAppToolResultOf(res) ??
                {
                  'content': [
                    {'type': 'text', 'text': 'The result was too large to hand to the app.'},
                  ],
                  'isError': true,
                };
          },
        );

  return ConnectedMcp._(
    apps: apps,
    tools: tools,
    catalog: catalog,
    listed: listed,
    results: results,
    instructions: instructions,
    protocols: protocols,
    refresh: (name) async {
      await reconnectors[name]?.ready(waitMsOf(name));
      final t = transports[name];
      if (t == null || t.closed) throw StateError('MCP server "$name" is not connected');
      mount(name, t, await listAllTools(t, () => _warnTruncated(log, name)));
      // Its skills too: a change of them reaches here the way a tool change does.
      await skillCatalogs[name]?.refresh();
    },
    close: () async {
      closed = true;
      for (final r in reconnectors.values) {
        r.stop();
      }
      for (final l in listeners.values) {
        l.stop();
      }
      listeners.clear();
      await Future.wait([for (final t in transports.values) t.close().catchError((_) {})]);
      if (ownClient) client.close();
    },
  );
}

void _warnTruncated(void Function(String, String) log, String name) => log(
  'warn',
  '[mcp] $name: tools/list still paginating after $maxToolListPages pages; the rest of the tools are not mounted',
);

/// An MCP tool's own failure (`isError`): its text is the error's message.
class McpToolError implements Exception {
  McpToolError(this.message);
  final String message;
  @override
  String toString() => message;
}
