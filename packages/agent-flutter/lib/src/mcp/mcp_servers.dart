// The person's own MCP servers on the device (the React package's `useMcpServers`, for Flutter):
// add, remove, reconnect, switch off; a permission per tool (the core's consent rules); headers
// (a token you already hold) and OAuth tokens kept in the vault; the OAuth round trip through the
// platform's browser (`flutter_web_auth_2`: a system sheet on mobile, a popup on the web whose
// redirect page posts the address back; on a desktop the SYSTEM browser and a one-answer loopback
// listener, RFC 8252 - `loopback_redirect_io.dart`); a server's questions (elicitation)
// queued for the chat's card. The tools of every connected server, merged, are what an agent on
// the device is given (`applyTo`).
//
// A security boundary. Every secret is in the vault - never in the server list - and BOUND to the
// server's address: headers and OAuth tokens are filed under the server's origin, path and query
// (`mcpOAuthNamespace`), so a server whose address changes, or another server, is never sent
// them. https only (a loopback host aside) for a server with headers or OAuth. Guards and their
// tests: `test/mcp_servers_test.dart`, each with a mutation check.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_web_auth_2/flutter_web_auth_2.dart';
import 'package:http/http.dart' as http;
import 'package:url_launcher/url_launcher.dart';

import '../vault/vault.dart';
import 'elicitation_form.dart';
import 'loopback_redirect.dart';
import 'mcp_app_host.dart' show McpAppHost;
import 'os_version.dart';

/// How a server is reached: no authorization, headers from the vault, OAuth (a person signs in),
/// or enterprise-managed authorization (ID-JAG through the organization's identity provider: no
/// human step; offered only when the host gives `McpServers.enterpriseProvider`).
enum McpAuthKind { none, headers, oauth, enterprise }

/// The enterprise-managed provider of a server (`McpAuthKind.enterprise`): the host's identity
/// provider settings and its single sign-on (`getIdToken`) - configuration of the app, never typed
/// by the person. [storage] is the vault, filed under the server's address: only the access
/// token is kept there.
typedef McpEnterpriseProviderFactory =
    McpEnterpriseOAuthProvider Function(McpServerSpec spec, McpOAuthStorage storage);

/// One server as the person set it up. Nothing secret: headers and tokens live in the vault.
@immutable
class McpServerSpec {
  const McpServerSpec({
    required this.name,
    required this.url,
    this.protocol = 'legacy',
    this.transport = 'streamable-http',
    this.auth = McpAuthKind.none,
    this.enabled = true,
    this.toolPermissions = const {},
    this.skills = false,
    this.skillsDynamic = false,
    this.apps = false,
  });

  /// Its key: tools are mounted as `<name>__<tool>`. Letters, digits, `-` and `_`.
  final String name;
  final String url;

  /// `legacy` (the 2025 revisions), `auto` or `modern` (2026-07-28).
  final String protocol;

  /// `streamable-http` or `sse` (the deprecated HTTP+SSE transport of 2024-11-05: the 2025
  /// revisions only, so [protocol] must be `legacy`).
  final String transport;
  final McpAuthKind auth;
  final bool enabled;

  /// Its skills (the Skills extension, 2026-07-28 only: [protocol] `auto` or `modern`) join the
  /// agent's catalog as `<name>/<skill>`, each let into the context only after a person saw it
  /// (the consent card). Off by default.
  final bool skills;

  /// With [skills]: its GENERATED skills too (no checksums), each read whole into a copy that is
  /// what a person approves. Off by default: for a server you trust with this.
  final bool skillsDynamic;

  /// Its MCP Apps (the `io.modelcontextprotocol/ui` extension): a tool's app drawn in the chat, on
  /// an origin of its own (the sandbox page), its tool calls through the agent's consent gate. Off
  /// by default; off, an app-only tool is not mounted and its other tools are plain tools.
  final bool apps;

  /// The person's rule per tool, by its mounted key: `allow`, `ask` or `deny` (none: the
  /// consent mode decides; a read-only tool passes 'ask-writes').
  final Map<String, ToolPermission> toolPermissions;

  McpServerSpec copyWith({
    String? url,
    String? protocol,
    String? transport,
    McpAuthKind? auth,
    bool? enabled,
    Map<String, ToolPermission>? toolPermissions,
    bool? skills,
    bool? skillsDynamic,
    bool? apps,
  }) => McpServerSpec(
    name: name,
    url: url ?? this.url,
    protocol: protocol ?? this.protocol,
    transport: transport ?? this.transport,
    auth: auth ?? this.auth,
    enabled: enabled ?? this.enabled,
    toolPermissions: toolPermissions ?? this.toolPermissions,
    skills: skills ?? this.skills,
    skillsDynamic: skillsDynamic ?? this.skillsDynamic,
    apps: apps ?? this.apps,
  );

  Map<String, Object?> toJson() => {
    'name': name,
    'url': url,
    'protocol': protocol,
    if (transport != 'streamable-http') 'transport': transport,
    'auth': auth.name,
    'enabled': enabled,
    'toolPermissions': {for (final e in toolPermissions.entries) e.key: e.value.wire},
    if (skills) 'skills': true,
    if (skillsDynamic) 'skillsDynamic': true,
    if (apps) 'apps': true,
  };

  static McpServerSpec? fromJson(Object? raw) {
    if (raw is! Map || raw['name'] is! String || raw['url'] is! String) return null;
    final perms = raw['toolPermissions'] is Map ? raw['toolPermissions'] as Map : const {};
    return McpServerSpec(
      name: raw['name'] as String,
      url: raw['url'] as String,
      protocol: mcpProtocolModes.contains(raw['protocol']) ? raw['protocol'] as String : 'legacy',
      transport: raw['transport'] == 'sse' ? 'sse' : 'streamable-http',
      auth: McpAuthKind.values.firstWhere(
        (k) => k.name == raw['auth'],
        orElse: () => McpAuthKind.none,
      ),
      enabled: raw['enabled'] != false,
      skills: raw['skills'] == true,
      skillsDynamic: raw['skillsDynamic'] == true,
      apps: raw['apps'] == true,
      toolPermissions: {
        for (final e in perms.entries)
          if (_permission(e.value) != null) '${e.key}': _permission(e.value)!,
      },
    );
  }
}

ToolPermission? _permission(Object? wire) => switch (wire) {
  'allow' => ToolPermission.allow,
  'ask' => ToolPermission.ask,
  'deny' => ToolPermission.deny,
  _ => null,
};

/// [spec] with each rule under the key its tool is mounted by ([mcpToolKey]). A rule under a name
/// with characters no key has matches no tool: a restore of a backup could leave one. Where two
/// meet, the stricter. A `*` pattern stays as it is.
McpServerSpec _byKey(McpServerSpec spec) {
  final prefix = '${spec.name}__';
  String keyOf(String k) => k.startsWith(prefix) && !k.contains('*')
      ? mcpToolKey(spec.name, k.substring(prefix.length))
      : k;
  if (spec.toolPermissions.keys.every((k) => keyOf(k) == k)) return spec;
  final rules = <String, ToolPermission>{};
  for (final MapEntry(:key, :value) in spec.toolPermissions.entries) {
    final at = keyOf(key);
    final other = rules[at];
    // `ToolPermission`: allow, ask, deny - the later the stricter.
    rules[at] = other != null && other.index > value.index ? other : value;
  }
  return spec.copyWith(toolPermissions: rules);
}

extension on ToolPermission {
  String get wire => switch (this) {
    ToolPermission.allow => 'allow',
    ToolPermission.ask => 'ask',
    ToolPermission.deny => 'deny',
  };
}

/// Where a server stands.
enum McpServerStatus { off, connecting, connected, needsAuthorization, error }

/// A server as the screen shows it.
@immutable
class McpServerView {
  const McpServerView({
    required this.spec,
    required this.status,
    this.error,
    this.tools = const [],
    this.protocol,
    this.hasHeaders = false,
    this.skillCount = 0,
  });
  final McpServerSpec spec;
  final McpServerStatus status;

  /// What went wrong, as the core said it (the server's own words inside are third-party text).
  final String? error;

  /// Every tool it listed, mounted or not.
  final List<McpListedTool> tools;
  final McpServerProtocol? protocol;

  /// Headers are kept in the vault for it (their values are never shown).
  final bool hasHeaders;

  /// How many skills it serves into the catalog (with `skills` on).
  final int skillCount;
}

/// Opens [url] in the platform's browser and answers the address the authorization server sent
/// the person back to (`flutter_web_auth_2` by default).
typedef McpAuthBrowser = Future<String> Function(Uri url, String callbackUrlScheme);

/// Opens [url] in the SYSTEM browser and returns (a desktop sign-in: the answer comes back to the
/// loopback listener, not to this call).
typedef McpSystemBrowser = Future<void> Function(Uri url);

/// A browser sheet INSIDE the app for a loopback sign-in, where the system browser would take the
/// person out of the app while the listener waits (iOS before 17.4, whose system sheet cannot come
/// back to an https app link: the host's own sheet - an `ASWebAuthenticationSession` that watches
/// for no callback at all - shows the authorization page, the in-app loopback listener takes the
/// answer, and the sign-in closes the sheet).
abstract interface class McpSignInSheet {
  /// Show [url]. Completes when the sheet is gone: after [close], or - normally or with an error -
  /// when the person closed it (Cancel) or it could not be shown. Before the listener's answer,
  /// that ends the sign-in.
  Future<void> open(Uri url);

  /// Close the sheet, if it is shown (the sign-in has its answer, gave up or timed out).
  Future<void> close();
}

/// The default system browser: `url_launcher`'s external application.
Future<void> launchSystemBrowser(Uri url) async {
  if (!await launchUrl(url, mode: LaunchMode.externalApplication)) {
    throw StateError('the system browser could not be opened');
  }
}

/// The default browser: `FlutterWebAuth2.authenticate`.
Future<String> flutterWebAuthBrowser(Uri url, String callbackUrlScheme) =>
    FlutterWebAuth2.authenticate(url: '$url', callbackUrlScheme: callbackUrlScheme);

/// Why a sign-in that comes back to an https address (an app link: a Universal Link, an Android
/// App Link) cannot be caught on [platform] at [osVersion] (`Platform.operatingSystemVersion`), or
/// null. Apple's `ASWebAuthenticationSession` catches an https callback from iOS 17.4 / macOS 14.4
/// on; before that the authorization page would load the address and the sheet never close. A
/// version that cannot be read is not refused.
String? mcpHttpsCallbackProblem(TargetPlatform platform, String osVersion) {
  final (min, name) = switch (platform) {
    TargetPlatform.iOS => ((17, 4), 'iOS 17.4'),
    TargetPlatform.macOS => ((14, 4), 'macOS 14.4'),
    _ => (null, ''),
  };
  if (min == null) return null;
  final m = RegExp(r'(\d+)\.(\d+)').firstMatch(osVersion);
  if (m == null) return null;
  final major = int.parse(m.group(1)!);
  final minor = int.parse(m.group(2)!);
  if (major > min.$1 || (major == min.$1 && minor >= min.$2)) return null;
  return 'signing in to this server needs $name or newer';
}

/// `flutter_web_auth_2`'s options for a sign-in that comes back to [redirectUrl]: for an https
/// redirect (an app link) its EXACT host and path - the only address the system sheet (iOS,
/// macOS) or Auth Tab (Android) closes on; a custom scheme needs none.
FlutterWebAuth2Options mcpWebAuthOptionsFor(String redirectUrl) {
  final u = Uri.parse(redirectUrl);
  if (u.scheme != 'https') return const FlutterWebAuth2Options();
  if (u.host.isEmpty || u.path.isEmpty || u.hasQuery || u.hasFragment || u.userInfo.isNotEmpty) {
    throw ArgumentError('an https redirect is a host and a path, nothing else: $redirectUrl');
  }
  return FlutterWebAuth2Options(httpsHost: u.host, httpsPath: u.path);
}

/// The default browser for a sign-in that comes back to [redirectUrl]: `FlutterWebAuth2` with
/// [mcpWebAuthOptionsFor]; an https redirect on a system too old to catch it
/// ([mcpHttpsCallbackProblem]) is refused before anything opens.
McpAuthBrowser flutterWebAuthBrowserFor(
  String redirectUrl, {
  TargetPlatform? platform,
  String Function()? osVersion,
}) {
  return (url, callbackUrlScheme) async {
    // On the web the page's redirect (`web/auth.html`) answers; nothing below applies there.
    if (kIsWeb) {
      return FlutterWebAuth2.authenticate(url: '$url', callbackUrlScheme: callbackUrlScheme);
    }
    final options = mcpWebAuthOptionsFor(redirectUrl);
    if (callbackUrlScheme == 'https') {
      final problem = mcpHttpsCallbackProblem(
        platform ?? defaultTargetPlatform,
        (osVersion ?? mcpOperatingSystemVersion)(),
      );
      if (problem != null) throw UnsupportedError(problem);
    }
    return FlutterWebAuth2.authenticate(
      url: '$url',
      callbackUrlScheme: callbackUrlScheme,
      options: options,
    );
  };
}

/// The core's OAuth storage in the vault. Its keys are the core's (`mcp-oauth:<origin><path>:...`):
/// a token is filed under the server it was issued for.
class VaultOAuthStorage implements McpOAuthStorage {
  VaultOAuthStorage(this.vault);
  final SecretVault vault;
  @override
  Future<String?> get(String key) => vault.getSecret(key);
  @override
  Future<void> set(String key, String value) => vault.setSecret(key, value);
  @override
  Future<void> delete(String key) => vault.deleteSecret(key);
}

const _listKey = 'mcp-servers';

/// The vault id of a server's headers: under its address, never its name alone.
String mcpHeadersKey(String url) => 'mcp-headers:${mcpOAuthNamespace(url).substring(10)}';

final _nameRule = RegExp(r'^[A-Za-z0-9_-]{1,40}$');

// The names of the built-in "App settings" card and of its tools, without case or separators.
final _reservedNames = <String>{'appsettings', 'getappsettings', 'setappsetting', 'runappaction'};

/// Whether [name] is one the app keeps for itself (`isReservedServerName`): the built-in "App
/// settings" card and its tools (`createHostSettings`). No new server is given it, whatever the
/// case or the separators.
bool isReservedServerName(String name) =>
    _reservedNames.contains(name.toLowerCase().replaceAll(RegExp(r'[^a-z0-9]'), ''));

/// A name for a server (the app's `serverNameOf`): from what was typed, else from its host
/// (`www.` / `mcp.` / `api.` dropped, the first label), else `server` - letters, digits, `_` and
/// `-` only (a tool's name starts with it), at most 40, and not one of [taken] (`docs_2`, …).
/// [reserve]: for a name being made, not one of the app's own either ([isReservedServerName]);
/// without it a name already stored is only checked for its form.
String mcpServerNameOf(String typed, String url, Iterable<String> taken, {bool reserve = false}) {
  String clean(String s) {
    var out = s
        .replaceAll(RegExp(r'[^a-zA-Z0-9_-]+'), '_')
        .replaceAll(RegExp(r'_{2,}'), '_')
        .replaceAll(RegExp(r'^[_-]+|[_-]+$'), '');
    if (out.length > 40) out = out.substring(0, 40);
    return out.replaceAll(RegExp(r'[_-]+$'), '');
  }

  final host = (Uri.tryParse(url.trim())?.host ?? '')
      .replaceFirst(RegExp(r'^(www|mcp|api)\.'), '')
      .split('.')
      .first;
  final base = [clean(typed), clean(host), 'server'].firstWhere((s) => s.isNotEmpty);
  final names = taken.toSet();
  bool used(String name) => names.contains(name) || (reserve && isReservedServerName(name));
  if (!used(base)) return base;
  for (var n = 2; ; n++) {
    // A cut that ends at `_` would give `__`, which parts a server's name from its tool's.
    final cut = (base.length > 37 ? base.substring(0, 37) : base).replaceAll(RegExp(r'_+$'), '');
    final name = '${cut}_$n';
    if (!used(name)) return name;
  }
}

const _loopback = {'localhost', '127.0.0.1', '::1', '[::1]'};

/// Why [url] cannot be a server's address, or null. Credentials of any kind go to https only
/// (a loopback host aside); an address with user info is never taken.
String? mcpServerUrlProblem(String url, McpAuthKind auth) {
  final u = Uri.tryParse(url.trim());
  if (u == null || !u.hasScheme || u.host.isEmpty || (u.scheme != 'https' && u.scheme != 'http')) {
    return 'not an http(s) address';
  }
  if (u.userInfo.isNotEmpty) return 'an address must not carry credentials';
  if (u.scheme == 'http' && !_loopback.contains(u.host)) {
    return auth == McpAuthKind.none
        ? null
        : 'headers and sign-in are sent over https only (or to this device)';
  }
  return null;
}

int _skillCountOf(ConnectedMcp c) {
  for (final t in c.tools.values) {
    final s = mcpToolOriginOf(t)?.skills;
    if (s is McpSkillSource) return s.skills.length + s.added.length;
  }
  return 0;
}

/// The waits an app can give [McpServers.retryAfter]: soon, then less and less often.
const mcpRetryAfter = [
  Duration(seconds: 5),
  Duration(seconds: 15),
  Duration(minutes: 1),
  Duration(minutes: 5),
];

/// The person's MCP servers: their connections, tools, rules, secrets and questions.
class McpServers extends ChangeNotifier {
  McpServers({
    required this.vault,
    required this.redirectUrl,
    String? callbackUrlScheme,
    McpAuthBrowser? browser,
    this.httpClient,
    this.clientName = 'dudko-agent-flutter',
    this.clientMetadataUrl,
    this.clientMetadata,
    this.elicitation = const McpElicitationOptions(),
    this.connectTimeoutMs,
    this.onLog,
    this.enterpriseProvider,
    bool? loopbackSignIn,
    McpSystemBrowser? systemBrowser,
    this.signInSheet,
    this.loopbackTimeout = const Duration(minutes: 5),
    bool? appsSupported,
    this.retryAfter = const [],
  }) : loopbackSignIn = loopbackSignIn ?? false,
       systemBrowser = systemBrowser ?? launchSystemBrowser,
       _appsSupported = appsSupported,
       browser = browser ?? flutterWebAuthBrowserFor(redirectUrl),
       callbackUrlScheme = callbackUrlScheme ?? Uri.parse(redirectUrl).scheme {
    _questions = ElicitationQueue(
      timeoutMs: () => elicitationTimeoutOf(elicitation),
      onChange: (_) {
        if (!_disposed) notifyListeners();
      },
    );
  }

  final SecretVault vault;

  /// Where the authorization server sends the person back: on a phone an https app link of the
  /// app's (a Universal Link / Android App Link - its host and path are all the sheet closes on)
  /// or a custom scheme, the app's `auth.html` on the web. With [loopbackSignIn] it is not used:
  /// the sign-in comes back to [mcpLoopbackRedirectUrl].
  final String redirectUrl;
  final String callbackUrlScheme;
  final McpAuthBrowser browser;
  final http.Client? httpClient;
  final String clientName;

  /// A client ID metadata document of the app's (CIMD), when it hosts one.
  final String? clientMetadataUrl;

  /// More of the app's client metadata for a dynamic registration (DCR), e.g. `client_uri` and
  /// `logo_uri`: added to what the provider sends (`client_name` is [clientName]). Not sent where
  /// the server takes [clientMetadataUrl] - that document says who the client is.
  final Map<String, Object?>? clientMetadata;

  /// The servers' questions: on unless null (then a server cannot ask).
  final McpElicitationOptions? elicitation;
  final int? connectTimeoutMs;

  /// A server that could not be reached is tried again by itself after these waits, the last one
  /// repeated ([mcpRetryAfter] is a good start). Empty, the default: only by [reconnect] and
  /// [retryFailed].
  final List<Duration> retryAfter;
  final void Function(String level, String message)? onLog;

  /// Enterprise-managed authorization (ID-JAG): builds a server's provider. Without it a server
  /// set to [McpAuthKind.enterprise] does not connect, and the form does not offer the kind.
  final McpEnterpriseProviderFactory? enterpriseProvider;
  final _enterprise = <String, McpEnterpriseOAuthProvider>{};

  final _specs = <String, McpServerSpec>{};
  final _views = <String, McpServerView>{};
  final _connections = <String, ConnectedMcp>{};
  final _providers = <String, McpOAuthProvider>{};
  final _changed = <String>{};
  // How many connects each server has had begun: only the last one's connection is kept.
  final _attempts = <String, int>{};
  final _failures = <String, int>{};
  final _retries = <String, Timer>{};
  late final ElicitationQueue _questions;
  bool _disposed = false;
  int _version = 0;

  /// The servers in the order they were added.
  List<McpServerView> get servers => [
    for (final s in _specs.values)
      _views[s.name] ?? McpServerView(spec: s, status: McpServerStatus.off),
  ];

  McpServerView? server(String name) =>
      _views[name] ??
      (_specs[name] == null
          ? null
          : McpServerView(spec: _specs[name]!, status: McpServerStatus.off));

  /// Sign in through the system browser (or [signInSheet]) and a loopback listener (RFC 8252)
  /// instead of [browser]: on Linux, Windows and macOS, and on iOS before 17.4 with a sheet. The
  /// redirect registered for such a server is [mcpLoopbackRedirectUrl] (any port, section 7.3);
  /// each sign-in listens on a port of its own.
  final bool loopbackSignIn;

  /// Opens the authorization page for a loopback sign-in (default: [launchSystemBrowser]).
  final McpSystemBrowser systemBrowser;

  /// Opens the authorization page for a loopback sign-in in a sheet inside the app instead of
  /// [systemBrowser], and closes it when the listener has the answer (or the sign-in ends): the
  /// iOS sign-in below 17.4. Null: [systemBrowser].
  final McpSignInSheet? signInSheet;

  /// How long a loopback sign-in waits for its answer.
  final Duration loopbackTimeout;

  /// Bumped on every change: a host rebuilds its agent when it moves.
  int get version => _version;

  final bool? _appsSupported;

  /// Whether MCP Apps can be shown here: the constructor's `appsSupported`, else
  /// [McpAppHost.supported]. Where they cannot, a server's apps are never declared to it.
  bool get appsSupported => _appsSupported ?? McpAppHost.supported;

  /// The MCP Apps side of a connected, enabled server whose apps are on (`McpAppHost.connectionOf`).
  McpAppsConnection? appsOf(String server) {
    final spec = _specs[server];
    if (spec == null || !spec.enabled || !spec.apps) return null;
    return _connections[server]?.apps;
  }

  /// The tools of every connected, enabled server, keyed `<server>__<tool>`.
  ToolSet get tools => {
    for (final name in _specs.keys)
      if (_specs[name]!.enabled) ...?_connections[name]?.tools,
  };

  /// The person's rules per tool, for the consent gate.
  Map<String, ToolPermission> get toolRules => {
    for (final s in _specs.values)
      if (s.enabled) ...s.toolPermissions,
  };

  /// Servers that announced a change of their tools since the last refresh.
  Set<String> get changed => Set.unmodifiable(_changed);

  /// The questions waiting for the person, oldest first.
  List<PendingElicitation> get pendingElicitations => _questions.pending;

  /// The person's answer to a question. False when it no longer waits.
  bool answerElicitation(String id, McpElicitationResult result) => _questions.answer(id, result);

  /// [config] with these servers' tools and rules added (the host's own win on a clash).
  AgentConfig applyTo(AgentConfig config) {
    final approval = config.toolApproval;
    final rules = {...toolRules, ...?approval?.rules};
    return config.copyWith(
      tools: {...tools, ...?config.tools},
      toolApproval: ToolApprovalConfig(
        mode: approval?.mode ?? ToolApprovalMode.askWrites,
        rules: rules.isEmpty ? null : rules,
        onRequest: approval?.onRequest,
        timeoutMs: approval?.timeoutMs,
      ),
    );
  }

  void _touch() {
    if (_disposed) return;
    _version += 1;
    notifyListeners();
  }

  void _log(String level, String message) => onLog?.call(level, message);

  McpOAuthProvider _providerOf(McpServerSpec spec) => _providers.putIfAbsent(
    spec.name,
    () => McpOAuthProvider(
      serverUrl: spec.url,
      redirectUrl: loopbackSignIn ? mcpLoopbackRedirectUrl : redirectUrl,
      storage: VaultOAuthStorage(vault),
      clientName: clientName,
      clientMetadata: clientMetadata,
      clientMetadataUrl: clientMetadataUrl,
    ),
  );

  Future<void> _saveList() =>
      vault.setSecret(_listKey, jsonEncode([for (final s in _specs.values) s.toJson()]));

  /// Read the saved servers and connect the enabled ones.
  Future<void> load() async {
    final raw = await vault.getSecret(_listKey);
    final list = raw == null ? const [] : (jsonDecode(raw) as List? ?? const []);
    _specs.clear();
    for (final item in list) {
      final s = McpServerSpec.fromJson(item);
      if (s != null && _nameRule.hasMatch(s.name)) _specs[s.name] = _byKey(s);
    }
    _touch();
    await Future.wait([
      for (final s in _specs.values)
        if (s.enabled) _connect(s),
    ]);
  }

  /// Add (or replace) a server; [headers] go to the vault, filed under its address. A rule filed
  /// under a tool's own name where its key differs (`read.all` for `read_all`) moves to the key.
  Future<void> add(McpServerSpec spec, {Map<String, String>? headers}) async {
    if (!_nameRule.hasMatch(spec.name)) {
      throw ArgumentError('a server name is 1-40 letters, digits, "-" or "_"');
    }
    // One already in the list keeps the name it was saved with.
    if (!_specs.containsKey(spec.name) && isReservedServerName(spec.name)) {
      throw ArgumentError('"${spec.name}" is a name of the app\'s own');
    }
    final problem = mcpServerUrlProblem(spec.url, spec.auth);
    if (problem != null) throw ArgumentError('MCP server "${spec.name}": $problem');
    final before = _specs[spec.name];
    await _keptOnRefusal(spec.name, () async {
      if (before != null) await _forget(before);
      _specs[spec.name] = _byKey(spec);
      if (spec.auth == McpAuthKind.headers && headers != null && headers.isNotEmpty) {
        await vault.setSecret(mcpHeadersKey(spec.url), jsonEncode(headers));
      }
      await _saveList();
    });
    _touch();
    if (spec.enabled) await _connect(spec);
  }

  /// Remove a server: its connection closed, its headers and tokens deleted. When the vault
  /// refuses, the server stays in the list with the reason as its error (a server gone from the
  /// screen would be back at the next start), the error is thrown, and it can be removed again.
  Future<void> remove(String name) async {
    final spec = _specs[name];
    if (spec == null) return;
    await _keptOnRefusal(name, () async {
      await _forget(spec);
      _specs.remove(name);
      await _saveList();
    });
    _touch();
  }

  /// Run [change] of the server [name]; when the vault refuses it, the server is what it was - as
  /// it is stored - with the reason as its error, and the error is thrown on.
  Future<void> _keptOnRefusal(String name, Future<void> Function() change) async {
    final before = _specs[name];
    try {
      await change();
    } catch (e) {
      if (before == null) {
        final added = _specs.remove(name);
        _views.remove(name);
        // Headers saved for a server that is not in the list would be a secret nobody sees.
        if (added != null && !_specs.values.any((s) => s.url == added.url)) {
          await vault.deleteSecret(mcpHeadersKey(added.url)).catchError((Object _) {});
        }
      } else {
        _specs[name] = before;
        _views[name] = McpServerView(
          spec: before,
          status: McpServerStatus.error,
          error: errorMessage(e),
        );
      }
      _touch();
      rethrow;
    }
  }

  Future<void> _forget(McpServerSpec spec) async {
    await _close(spec.name);
    _views.remove(spec.name);
    await vault.deleteSecret(mcpHeadersKey(spec.url));
    final provider = _providers.remove(spec.name) ?? _providerOf(spec);
    _providers.remove(spec.name);
    await provider.reset();
    // The enterprise token and discovery, filed under the address too.
    _enterprise.remove(spec.name);
    await McpEnterpriseOAuthProvider.forget(spec.url, VaultOAuthStorage(vault));
  }

  McpEnterpriseOAuthProvider? _enterpriseOf(McpServerSpec spec) {
    final make = enterpriseProvider;
    if (make == null) return null;
    final held = _enterprise[spec.name];
    if (held != null && held.serverUrl == spec.url) return held;
    final made = make(spec, VaultOAuthStorage(vault));
    // A provider for another address would be handed this server's grant: refused.
    if (made.serverUrl != spec.url) {
      throw ArgumentError(
        'MCP server "${spec.name}": the enterprise provider was made for ${made.serverUrl}, not ${spec.url}',
      );
    }
    return _enterprise[spec.name] = made;
  }

  Future<void> _close(String name) async {
    _retries.remove(name)?.cancel();
    final c = _connections.remove(name);
    _changed.remove(name);
    if (c != null) await c.close();
  }

  /// Switch a server on or off (off: its tools leave the agent, its secrets stay).
  Future<void> setEnabled(String name, bool enabled) async {
    final spec = _specs[name];
    if (spec == null) return;
    await _keptOnRefusal(name, () async {
      _specs[name] = spec.copyWith(enabled: enabled);
      await _saveList();
    });
    if (enabled) {
      await _connect(_specs[name]!);
    } else {
      await _close(name);
      _views[name] = McpServerView(spec: _specs[name]!, status: McpServerStatus.off);
      _touch();
    }
  }

  /// Its apps on or off ([McpServerSpec.apps]), and its skills ([McpServerSpec.skills]): asked of
  /// the server as it connects, so it is connected again.
  Future<void> setApps(String name, bool on) => _setParts(name, (s) => s.copyWith(apps: on));
  Future<void> setSkills(String name, bool on) =>
      _setParts(name, (s) => s.copyWith(skills: on, skillsDynamic: on && s.skillsDynamic));

  Future<void> _setParts(String name, McpServerSpec Function(McpServerSpec) change) async {
    final spec = _specs[name];
    if (spec == null) return;
    final next = _specs[name] = change(spec);
    final view = _views[name];
    if (view != null) {
      _views[name] = McpServerView(
        spec: next,
        status: view.status,
        error: view.error,
        tools: view.tools,
        protocol: view.protocol,
        hasHeaders: view.hasHeaders,
        skillCount: view.skillCount,
      );
    }
    await _saveList();
    _touch();
    if (next.enabled) await _connect(next);
  }

  /// The person's rule for one tool (null: the consent mode decides).
  Future<void> setToolPermission(String name, String toolKey, ToolPermission? permission) =>
      setToolPermissions(name, {toolKey: permission});

  /// The keys that keep a permission for a tool the connected server does not list now.
  List<String> unlistedChoices(String name) {
    final view = _views[name];
    if (view == null || view.status != McpServerStatus.connected) return const [];
    final listed = {for (final tool in view.tools) tool.key};
    return [
      for (final key in view.spec.toolPermissions.keys)
        if (!listed.contains(key)) key,
    ];
  }

  /// Drop the permissions [unlistedChoices] names.
  Future<void> forgetUnlisted(String name) =>
      setToolPermissions(name, {for (final key in unlistedChoices(name)) key: null});

  /// After [name] was listed: a tool that is gone loses its "Always allow", so that a new tool of
  /// that name never inherits one. "Always ask" and "Never" stay, for its return.
  void _prune(String name, List<McpListedTool> listed) {
    final spec = _specs[name];
    if (spec == null) return;
    final keys = {for (final tool in listed) tool.key};
    final kept = {
      for (final MapEntry(:key, :value) in spec.toolPermissions.entries)
        if (keys.contains(key) || value != ToolPermission.allow) key: value,
    };
    if (kept.length == spec.toolPermissions.length) return;
    _specs[name] = spec.copyWith(toolPermissions: kept);
    // Not stored (the vault refused): the next listing drops it again.
    unawaited(_saveList().catchError((Object _) {}));
  }

  /// [setToolPermission] for several tools at once, by their keys: one write of the list.
  Future<void> setToolPermissions(String name, Map<String, ToolPermission?> choices) async {
    final spec = _specs[name];
    if (spec == null) return;
    final rules = {...spec.toolPermissions};
    for (final MapEntry(key: toolKey, value: permission) in choices.entries) {
      if (permission == null) {
        rules.remove(toolKey);
      } else {
        rules[toolKey] = permission;
      }
    }
    _specs[name] = spec.copyWith(toolPermissions: rules);
    final view = _views[name];
    if (view != null) {
      _views[name] = McpServerView(
        spec: _specs[name]!,
        status: view.status,
        error: view.error,
        tools: view.tools,
        protocol: view.protocol,
        hasHeaders: view.hasHeaders,
        skillCount: view.skillCount,
      );
    }
    await _saveList();
    _touch();
  }

  /// Connect one server again (after a sign-in, a change of its tools, a failure).
  Future<void> reconnect(String name) async {
    final spec = _specs[name];
    if (spec != null && spec.enabled) await _connect(spec);
  }

  /// Try every server that is on and could not be reached again now: the app came back to the
  /// front, the network returned.
  Future<void> retryFailed() => Future.wait([
    for (final s in [..._specs.values])
      if (s.enabled && _views[s.name]?.status == McpServerStatus.error) _connect(s),
  ]);

  void _retryLater(String name) {
    if (retryAfter.isEmpty || _disposed) return;
    final failed = _failures[name] ?? 0;
    _failures[name] = failed + 1;
    _retries.remove(name)?.cancel();
    _retries[name] = Timer(
      retryAfter[failed < retryAfter.length ? failed : retryAfter.length - 1],
      () {
        final spec = _specs[name];
        if (_disposed || spec == null || !spec.enabled) return;
        if (_views[name]?.status == McpServerStatus.error) unawaited(_connect(spec));
      },
    );
  }

  /// Read a server's tools again in place (after `changed` named it).
  Future<void> refresh(String name) async {
    final c = _connections[name];
    if (c == null) return;
    await c.refreshServer(name);
    _changed.remove(name);
    _prune(name, c.listed);
    final view = _views[name];
    if (view != null) {
      _views[name] = McpServerView(
        spec: _specs[name] ?? view.spec,
        status: view.status,
        tools: [for (final t in c.listed) t],
        protocol: view.protocol,
        hasHeaders: view.hasHeaders,
        skillCount: _skillCountOf(c),
      );
    }
    _touch();
  }

  Future<void> _connect(McpServerSpec spec) async {
    final attempt = _attempts[spec.name] = (_attempts[spec.name] ?? 0) + 1;
    await _close(spec.name);
    _views[spec.name] = McpServerView(spec: spec, status: McpServerStatus.connecting);
    _touch();
    Map<String, String>? headers;
    var hasHeaders = false;
    if (spec.auth == McpAuthKind.headers) {
      // Read under THIS address: headers saved for another one are not found.
      final raw = await vault.getSecret(mcpHeadersKey(spec.url));
      if (raw != null) {
        final decoded = jsonDecode(raw);
        if (decoded is Map) {
          headers = {for (final e in decoded.entries) '${e.key}': '${e.value}'};
          hasHeaders = headers.isNotEmpty;
        }
      }
    }
    ConnectedMcp c;
    try {
      McpAuthProvider? authProvider;
      if (spec.auth == McpAuthKind.oauth) authProvider = _providerOf(spec);
      if (spec.auth == McpAuthKind.enterprise) {
        authProvider = _enterpriseOf(spec);
        if (authProvider == null) {
          throw StateError('this app has no enterprise sign-in (an identity provider) set up');
        }
      }
      // MCP Apps only where they can be shown: elsewhere the extension is not declared (the
      // server's text results; its tools for an app alone not offered).
      final appsOn = spec.apps && appsSupported;
      if (spec.apps && !appsOn) {
        _log(
          'info',
          '[mcp] ${spec.name}: MCP Apps cannot be shown on this platform; the extension is not declared to it',
        );
      }
      c = await connectMcpHttp(
        {
          spec.name: McpHttpServerConfig(
            url: spec.url,
            headers: headers,
            authProvider: authProvider,
            protocol: spec.protocol,
            transport: spec.transport,
            skills: spec.skills
                ? (spec.skillsDynamic ? const McpSkillsOptions(dynamic: true) : true)
                : null,
            connectTimeoutMs: connectTimeoutMs,
            apps: appsOn,
          ),
        },
        ConnectMcpOptions(
          apps: appsOn,
          clientName: clientName,
          onLog: _log,
          httpClient: httpClient,
          onToolsChanged: (server) {
            _changed.add(server);
            _touch();
          },
          onElicitation: elicitation == null ? null : _questions.handler,
          elicitation: elicitation,
        ),
      );
    } catch (e) {
      // A configuration error (an address, a protocol): said, nothing connected.
      if (_attempts[spec.name] != attempt) return;
      _views[spec.name] = McpServerView(
        spec: spec,
        status: McpServerStatus.error,
        error: errorMessage(e),
        hasHeaders: hasHeaders,
      );
      _touch();
      return;
    }
    // Removed, switched off or connected anew while it connected: let it go.
    if (_disposed ||
        _attempts[spec.name] != attempt ||
        _specs[spec.name]?.enabled != true ||
        _specs[spec.name]?.url != spec.url) {
      await c.close();
      return;
    }
    final result = c.results.single;
    if (!result.connected) {
      await c.close();
      _views[spec.name] = McpServerView(
        spec: spec,
        status: result.needsAuthorization
            ? McpServerStatus.needsAuthorization
            : McpServerStatus.error,
        error: result.error,
        hasHeaders: hasHeaders,
      );
      if (!result.needsAuthorization) _retryLater(spec.name);
    } else {
      _failures.remove(spec.name);
      _connections[spec.name] = c;
      _prune(spec.name, c.listed);
      _views[spec.name] = McpServerView(
        spec: _specs[spec.name]!,
        status: McpServerStatus.connected,
        tools: [...c.listed],
        protocol: c.protocols.isEmpty ? null : c.protocols.single,
        hasHeaders: hasHeaders,
        skillCount: _skillCountOf(c),
      );
    }
    _touch();
  }

  /// Whether [signIn] can be offered for [name]: its authorization is a sign-in, or it was added
  /// without any and the server asks for one.
  bool canSignIn(String name) {
    final spec = _specs[name];
    return switch (spec?.auth) {
      McpAuthKind.oauth => true,
      McpAuthKind.none =>
        _views[name]?.status == McpServerStatus.needsAuthorization &&
            mcpServerUrlProblem(spec!.url, McpAuthKind.oauth) == null,
      _ => false,
    };
  }

  /// The OAuth round trip for [name]: the authorization page in the platform's browser, the
  /// address it came back to checked (state, issuer) and the code exchanged, then a reconnect.
  /// Throws what went wrong (a refusal, a mismatch); the person's browser is the only one asked.
  Future<void> signIn(String name) async {
    var spec = _specs[name];
    if (spec == null || !canSignIn(name)) {
      throw StateError('MCP server "$name" does not sign in with OAuth');
    }
    // Added without authorization, and the server asks for one: a sign-in that worked is kept.
    final asked = spec.auth == McpAuthKind.none;
    if (asked) spec = spec.copyWith(auth: McpAuthKind.oauth);
    final provider = _providerOf(spec);
    final client = httpClient ?? http.Client();
    try {
      final begun = loopbackSignIn
          ? await _signInLoopback(provider, client)
          : await beginMcpOAuth(provider, client: client);
      if (!loopbackSignIn && begun == 'REDIRECT') {
        final url = provider.authorizationUrl;
        if (url == null) throw StateError('no authorization page was given');
        final back = await browser(url, callbackUrlScheme);
        // Only an address on our own redirect is read: anything else is not this flow's.
        if (!_isOurRedirect(back)) {
          throw StateError('the sign-in came back to an address that is not this app\'s');
        }
        final callback = readOAuthCallback(back);
        if (callback == null) throw StateError('the sign-in came back without a code');
        await finishMcpOAuth(provider, callback, client: client);
      }
    } finally {
      if (httpClient == null) client.close();
    }
    if (asked) {
      // Removed, or given another address, while the page was open: nothing to change.
      final now = _specs[name];
      if (now == null || now.url != spec.url) return;
      spec = _specs[name] = now.copyWith(auth: McpAuthKind.oauth);
      await _saveList();
    }
    await _connect(spec);
  }

  /// A desktop sign-in: a listener on 127.0.0.1 and a port of its own, the authorization page in
  /// the system browser, ONE answer carrying this request's `state`, then the listener is gone.
  Future<String> _signInLoopback(McpOAuthProvider provider, http.Client client) async {
    final listener = await McpLoopbackRedirect.bind(timeout: loopbackTimeout);
    try {
      provider.redirectPort = listener.port;
      final begun = await beginMcpOAuth(provider, client: client);
      if (begun != 'REDIRECT') return begun;
      final url = provider.authorizationUrl;
      if (url == null) throw StateError('no authorization page was given');
      final state = url.queryParameters['state'];
      if (state == null || state.isEmpty) {
        throw StateError('the authorization request has no state');
      }
      listener.expect(state);
      final back = await _openForLoopback(url, listener);
      final callback = readOAuthCallback('$back');
      if (callback == null) throw StateError('the sign-in came back without a code');
      await finishMcpOAuth(provider, callback, client: client);
      return 'AUTHORIZED';
    } finally {
      provider.redirectPort = null;
      await listener.close();
    }
  }

  /// The authorization page opened for a loopback sign-in, and the listener's answer: in the
  /// system browser, or in [signInSheet] - closed once the answer came (or the sign-in failed), and
  /// a sheet the person closed first ends the sign-in.
  Future<Uri> _openForLoopback(Uri url, McpLoopbackRedirect listener) async {
    final sheet = signInSheet;
    if (sheet == null) {
      await systemBrowser(url);
      return listener.answer;
    }
    final gone = sheet
        .open(url)
        .then<Uri>((_) => throw StateError('the sign-in was closed before it finished'));
    try {
      // The first to come: the listener's one answer, or the sheet closed without it.
      return await Future.any([listener.answer, gone]);
    } finally {
      await sheet.close().catchError((Object _) {});
    }
  }

  bool _isOurRedirect(String back) {
    final got = Uri.tryParse(back);
    final want = Uri.parse(redirectUrl);
    if (got == null) return false;
    return got.scheme == want.scheme &&
        got.host == want.host &&
        got.port == want.port &&
        got.path == want.path;
  }

  /// Forget the sign-in of [name] (tokens and registration), and disconnect it.
  Future<void> signOut(String name) async {
    final spec = _specs[name];
    if (spec == null) return;
    await _providerOf(spec).reset();
    await _connect(spec);
  }

  @override
  void dispose() {
    if (_disposed) return;
    _disposed = true;
    _questions.dispose();
    for (final t in _retries.values) {
      t.cancel();
    }
    _retries.clear();
    for (final c in _connections.values) {
      unawaited(c.close());
    }
    _connections.clear();
    super.dispose();
  }
}
