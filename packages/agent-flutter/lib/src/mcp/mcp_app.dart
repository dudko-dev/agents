// MCP Apps, the host's side, as pure Dart (no Flutter): a port of agent-web-ui's `mcp-app.ts` (the
// security core of `<McpAppFrame>`), `mcp-app-policy.ts` (what the host and the sandbox page agree
// on) and `prompt-arming.ts` (the input protection of every "yes" to an app) - the same names, the
// same answers. `tool/gen_mcp_app_fixtures.mjs` runs the TypeScript on fixed inputs and scripted
// bridge conversations and writes `test/generated/mcp_app_cases.json`; `test/mcp_app_test.dart`
// runs this port on the same inputs - a differing answer, or stale fixtures, is red.
//
// An app on Flutter runs on an origin of its own, always: the sandbox page (`/sandbox/v1/<policy>`,
// agent-web-ui's `./mcp-app-sandbox`, the page `apps/app-sandbox` serves) on ANOTHER origin than
// the app's host page, framed by the shell (`buildMcpAppSandboxShell`: no script, `frame-src`
// pinned to the proxy's URL) - in a WebView on a device, in an `<iframe>` on the web. There is no
// opaque `srcdoc` fallback here: without a sandbox page an app is not shown.

import 'dart:convert';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show AppSamplingError;

// ── mcp-app-policy.ts ──

/// The proxy tells the host it can take the app (Sandbox -> Host; content-free).
const mcpAppSandboxProxyReady = 'ui/notifications/sandbox-proxy-ready';

/// The host hands the proxy the app's HTML (Host -> Sandbox), once.
const mcpAppSandboxResourceReady = 'ui/notifications/sandbox-resource-ready';

/// The specification reserves these between a host and its proxy: never relayed to or from an app.
bool isMcpAppSandboxMessage(Object? data) =>
    data is Map &&
    data['method'] is String &&
    (data['method'] as String).startsWith('ui/notifications/sandbox-');

/// The query parameter of the sandbox page that carries the scheme (`?scheme=dark`).
const mcpAppSchemeParam = 'scheme';

/// `light` or `dark` exactly; anything else is no scheme.
String? mcpAppColorScheme(Object? value) =>
    value == 'light' || value == 'dark' ? value as String : null;

/// The policy of an app's document: scripts and styles inline, `data:` / `blob:` media, and the
/// network ONLY where the resource declared it. The lists must already be checked origins.
String mcpAppPolicy({required List<String> connect, required List<String> resources}) {
  final from = resources.isNotEmpty ? ' ${resources.join(' ')}' : '';
  return [
    "default-src 'none'",
    "script-src 'unsafe-inline' 'wasm-unsafe-eval'$from",
    "style-src 'unsafe-inline'$from",
    'img-src data: blob:$from',
    'font-src data:$from',
    'media-src data: blob:$from',
    connect.isNotEmpty ? 'connect-src ${connect.join(' ')}' : "connect-src 'none'",
    "frame-src 'none'",
    "child-src 'none'",
    "worker-src 'none'",
    "object-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "webrtc 'block'",
  ].join('; ');
}

const _label = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const _host = '(?:\\*\\.)?$_label(?:\\.$_label)*';
const _port = '(?::\\d{1,5})?';
final _secureOrigin = RegExp('^(?:https|wss)://$_host$_port\$');
final _loopbackOrigin = RegExp('^(?:http|ws)://(?:localhost|127\\.0\\.0\\.1|\\[::1\\])$_port\$');

/// One declared CSP entry as a source expression a policy may carry, or null (the core's
/// `mcpAppOrigin`, copied).
String? mcpAppPolicyOrigin(Object? entry) {
  if (entry is! String || entry.length > 300) return null;
  final value = entry.trim().toLowerCase().replaceFirst(RegExp(r'/$'), '');
  if (_secureOrigin.hasMatch(value)) {
    final host = value.replaceFirst(RegExp(r'^[a-z]+://'), '').replaceFirst(RegExp(r':\d+$'), '');
    if (host.startsWith('*.') && !host.substring(2).contains('.')) return null;
    return value;
  }
  return _loopbackOrigin.hasMatch(value) ? value : null;
}

/// At most this many origins per list.
const mcpAppPolicyMaxOrigins = 32;

/// A policy token longer than this is not put in a URL.
const mcpAppPolicyTokenMaxChars = 4096;

final _b64url = RegExp(r'^[A-Za-z0-9_-]+$');

/// The policy as one path segment (base64url of `{"c":[…],"r":[…]}`), or null when it does not fit.
String? mcpAppPolicyToken({required List<String> connect, required List<String> resources}) {
  final json = jsonEncode({'c': connect, 'r': resources});
  if (RegExp(r'[^\x20-\x7e]').hasMatch(json)) return null;
  final token = base64
      .encode(utf8.encode(json))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replaceFirst(RegExp(r'(?<!=)=+$'), '');
  return token.length <= mcpAppPolicyTokenMaxChars ? token : null;
}

List<String>? _originList(Object? value) {
  if (value is! List || value.length > mcpAppPolicyMaxOrigins) return null;
  final out = <String>[];
  for (final entry in value) {
    if (entry is! String || mcpAppPolicyOrigin(entry) != entry || out.contains(entry)) return null;
    out.add(entry);
  }
  return out;
}

/// The policy a token stands for, or null for anything that is not exactly what
/// [mcpAppPolicyToken] writes.
({List<String> connect, List<String> resources})? mcpAppPolicyOfToken(Object? token) {
  if (token is! String ||
      token.isEmpty ||
      token.length > mcpAppPolicyTokenMaxChars ||
      !_b64url.hasMatch(token)) {
    return null;
  }
  Object? parsed;
  try {
    final b64 = token.replaceAll('-', '+').replaceAll('_', '/');
    final bytes = jsAtob(b64);
    if (bytes == null) return null;
    parsed = jsonDecode(latin1.decode(bytes));
  } catch (_) {
    return null;
  }
  if (parsed is! Map) return null;
  if (parsed.length != 2 || !parsed.containsKey('c') || !parsed.containsKey('r')) return null;
  final connect = _originList(parsed['c']);
  final resources = _originList(parsed['r']);
  if (connect == null || resources == null) return null;
  return mcpAppPolicyToken(connect: connect, resources: resources) == token
      ? (connect: connect, resources: resources)
      : null;
}

// ── html-preview.ts (what the shell needs) ──

/// An attribute value, escaped.
String escapeAttribute(String value) => value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');

/// A `<meta>` that carries a Content-Security-Policy.
String cspMetaTag(String policy) =>
    '<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(policy)}">';

// ── mcp-app.ts ──

/// The revision of the extension this host speaks.
const mcpAppProtocolVersion = '2026-01-26';

/// An app's frame height, before it says how tall it is.
const appDefaultHeight = 360;
const appMinHeight = 120;
const appMaxHeight = 800;
const appHeightScreens = 3;
const appHeightCeiling = 6000;

/// The tallest an inline app's frame is drawn, for a chat [viewHeight] px tall.
int appHeightCap(num? viewHeight) {
  if (viewHeight == null || !viewHeight.isFinite || viewHeight <= 0) return appMaxHeight;
  final screens = ((viewHeight * appHeightScreens) / 100).floor() * 100;
  return math.min(appHeightCeiling, math.max(appMaxHeight, screens));
}

/// The cap of a frame that is already drawn, when the chat's height changes: never less than
/// the cap it had.
int nextAppHeightCap(num current, num? viewHeight) {
  final now = appHeightCap(viewHeight);
  return current.isFinite && current > now ? math.min(appHeightCeiling, current.toInt()) : now;
}

/// At most this many requests of one app wait at once.
const mcpAppMaxInFlight = 3;
const mcpAppMaxMessageChars = 4000;
const mcpAppMaxUrlChars = 2048;
const mcpAppMaxArgsChars = 64000;

/// JavaScript's `Math.round` (half up).
int _jsRound(num x) => (x + 0.5).floor();

/// An app's wish for a height, as the frame draws it.
int clampAppHeight(num height, [num max = appMaxHeight]) => math
    .min(
      math.max(appMinHeight, math.min(appHeightCeiling, max.isFinite ? max : appMaxHeight)),
      math.max(appMinHeight, _jsRound(height.isFinite ? height : appDefaultHeight)),
    )
    .toInt();

List<String> _origins(List<Object?>? list) {
  final out = <String>[];
  for (final entry in list ?? const <Object?>[]) {
    final origin = mcpAppPolicyOrigin(entry);
    if (origin != null && !out.contains(origin)) out.add(origin);
  }
  return out;
}

/// The policy of an app's document from a resource's declared CSP (each entry checked again).
String mcpAppCsp([Map<String, Object?>? csp]) => mcpAppPolicy(
  connect: _origins(csp?['connectDomains'] as List?),
  resources: _origins(csp?['resourceDomains'] as List?),
);

/// The origins the policy actually grants: what the app is told in `hostCapabilities.sandbox`.
Map<String, Object?> grantedAppCsp([Map<String, Object?>? csp]) => {
  'connectDomains': _origins(csp?['connectDomains'] as List?),
  'resourceDomains': _origins(csp?['resourceDomains'] as List?),
};

/// A link an app asks to open, taken apart for the prompt: the host is what the user checks.
class AppLink {
  const AppLink({required this.href, required this.scheme, required this.host, required this.rest});
  final String href;
  final String scheme;

  /// The host (and port), an internationalised name in punycode (as the browser goes there).
  final String host;
  final String rest;
  Map<String, Object?> toJson() => {'href': href, 'scheme': scheme, 'host': host, 'rest': rest};
}

/// An `http(s)` URL with a host and no credentials, at most [mcpAppMaxUrlChars]; else null.
AppLink? appLinkOf(Object? value) {
  if (value is! String || value.length > mcpAppMaxUrlChars) return null;
  final href = whatwgHref(value);
  if (href == null) return null;
  final m = RegExp(r'^(https?)://([^/?#]*)(.*)$', dotAll: true).firstMatch(href);
  if (m == null) return null;
  final authority = m.group(2)!;
  if (authority.contains('@')) return null;
  if (authority.isEmpty || authority.startsWith(':')) return null;
  final scheme = '${m.group(1)}://';
  return AppLink(href: href, scheme: scheme, host: authority, rest: m.group(3)!);
}

final _hidden = RegExp(
  '[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f\\u200b-\\u200f\\u202a-\\u202e\\u2066-\\u2069\\ufeff]',
);

/// The text of a `ui/message` an app sends: text blocks only (one, or a list of at most 20),
/// joined, without invisible characters, at most [mcpAppMaxMessageChars]; else null.
String? appMessageTextOf(Object? content) {
  final blocks = content is List ? content : (content == null ? const [] : [content]);
  if (blocks.isEmpty || blocks.length > 20) return null;
  final texts = <String>[];
  for (final block in blocks) {
    if (block is! Map || block['type'] != 'text' || block['text'] is! String) return null;
    texts.add(block['text'] as String);
  }
  final text = texts.join('\n\n').replaceAll(_hidden, '').trim();
  return text.isNotEmpty && text.length <= mcpAppMaxMessageChars ? text : null;
}

/// The requests an app may make of this host. Any other is answered "method not found".
const mcpAppRequests = [
  'ui/initialize',
  'ping',
  'tools/call',
  'ui/open-link',
  'ui/message',
  'ui/request-display-mode',
];

/// Requests answered only when the host turned the feature on.
const mcpAppOptionalRequests = ['ui/download-file', 'sampling/createMessage'];

/// The notifications this host reads. Any other is dropped.
const mcpAppNotifications = ['ui/notifications/initialized', 'ui/notifications/size-changed'];

/// An error the bridge answers with: a JSON-RPC code and a message for the app.
class McpAppRpcError implements Exception {
  McpAppRpcError(this.code, this.message);
  final int code;
  final String message;
  @override
  String toString() => message;
}

const _methodNotFound = -32601;
const _invalidParams = -32602;
const _invalidRequest = -32600;

/// The host refused: the user said no, too many requests, not initialized.
const mcpAppRefused = -32000;

/// The modes the extension names.
const mcpAppDisplayModes = ['inline', 'fullscreen', 'pip'];

/// A file an app asks the host to save (`ui/download-file`), checked by [appDownloadOf].
class AppDownload {
  const AppDownload.embedded({required this.name, this.mimeType, required Uint8List this.bytes})
    : kind = 'embedded',
      uri = null;
  const AppDownload.link({required String this.uri, required this.name, this.mimeType})
    : kind = 'link',
      bytes = null;

  /// `embedded` | `link`.
  final String kind;
  final String name;
  final String? mimeType;
  final Uint8List? bytes;
  final String? uri;

  Map<String, Object?> toJson() => {
    'kind': kind,
    if (uri != null) 'uri': uri,
    'name': name,
    'mimeType': ?mimeType,
    if (bytes != null) 'bytes': base64.encode(bytes!),
  };
}

/// What the host does for an app (the user is asked inside these, never by the bridge).
class McpAppBridgeHandlers {
  const McpAppBridgeHandlers({
    required this.callTool,
    required this.openLink,
    required this.message,
    required this.resize,
    this.displayMode,
    this.downloadFile,
    this.sample,
  });
  final Future<Object?> Function(String name, Map<String, Object?> args) callTool;
  final Future<bool> Function(AppLink link) openLink;
  final Future<bool> Function(String text) message;
  final void Function(num height) resize;
  final Future<String> Function(String mode)? displayMode;
  final Future<bool> Function(AppDownload file)? downloadFile;
  final Future<Object?> Function(Map<String, Object?> params)? sample;
}

bool _validId(Object? id) =>
    (id is String && id.isNotEmpty && id.length <= 100) || (id is num && id.isFinite);

/// One app's conversation with the host (the extension's JSON-RPC over `postMessage`). It never
/// touches a frame: [receive] is given what arrived - from the right frame, the caller checked -
/// and `post` sends. Requests outside the allow-list get "method not found"; before
/// `ui/initialize`, only `ping` is answered; parameters are checked before a handler sees them;
/// at most `maxInFlight` requests run at once. The tool's input and result are sent once, after
/// the app's `ui/notifications/initialized`.
class McpAppBridge {
  McpAppBridge({
    required this.post,
    required this.handlers,
    required this.hostInfo,
    required this.hostCapabilities,
    required Map<String, Object?> hostContext,
    required this.toolInput,
    this.toolResult,
    this.cancelledReason,
    this.maxInFlight,
  }) : hostContext = {...hostContext};
  final void Function(Map<String, Object?> message) post;
  final McpAppBridgeHandlers handlers;
  final Map<String, Object?> hostInfo;
  final Map<String, Object?> hostCapabilities;
  final Map<String, Object?> hostContext;
  final Map<String, Object?> toolInput;
  final Object? toolResult;
  final String? cancelledReason;
  final int? maxInFlight;

  bool _initializeSeen = false;
  bool _delivered = false;
  int _inFlight = 0;
  bool _closed = false;
  int _seq = 0;
  List<String>? _appModes;

  /// The app said it is ready, and was given the tool's input and result.
  bool get initialized => _delivered;

  /// Stop answering: the frame is gone or was reloaded.
  void close() => _closed = true;

  /// Tell the app it is being torn down (not waited for).
  void teardown(String reason) {
    if (!_delivered || _closed) return;
    _seq += 1;
    _send({
      'jsonrpc': '2.0',
      'id': 'host-teardown-$_seq',
      'method': 'ui/resource-teardown',
      'params': {'reason': reason},
    });
  }

  /// The display modes the app declared at `ui/initialize`.
  List<String>? get appDisplayModes => _appModes == null ? null : [..._appModes!];

  /// How the app is shown now.
  String get displayMode {
    final mode = hostContext['displayMode'];
    return mcpAppDisplayModes.contains(mode) ? mode as String : 'inline';
  }

  /// Tell an initialized app that part of the host context changed (the theme).
  void updateContext(Map<String, Object?> patch) {
    hostContext.addAll(patch);
    if (_delivered && !_closed) {
      _send({'jsonrpc': '2.0', 'method': 'ui/notifications/host-context-changed', 'params': patch});
    }
  }

  /// One message from the app's frame.
  void receive(Object? data) {
    if (_closed || data is! Map || data['jsonrpc'] != '2.0') return;
    final method = data['method'];
    final Object? id = data['id'];
    if (!data.containsKey('method')) return;
    if (method is! String || method.isEmpty || method.length > 100) {
      if (_validId(id)) _error(id!, _invalidRequest, 'Invalid request');
      return;
    }
    if (!data.containsKey('id')) {
      _notification(method, data['params']);
      return;
    }
    if (!_validId(id)) return;
    final params = data['params'];
    if (data.containsKey('params') && params is! Map) {
      _error(id!, _invalidParams, 'params must be an object');
      return;
    }
    _request(id!, method, params is Map ? params.cast<String, Object?>() : <String, Object?>{});
  }

  void _send(Map<String, Object?> message) {
    if (!_closed) post(message);
  }

  void _error(Object id, int code, String message) => _send({
    'jsonrpc': '2.0',
    'id': id,
    'error': {'code': code, 'message': message},
  });

  void _notification(String method, Object? params) {
    final p = params is Map ? params : const {};
    if (method == 'ui/notifications/initialized') {
      if (!_initializeSeen || _delivered) return;
      _delivered = true;
      _send({
        'jsonrpc': '2.0',
        'method': 'ui/notifications/tool-input',
        'params': {'arguments': toolInput},
      });
      _send(
        toolResult == null
            ? {
                'jsonrpc': '2.0',
                'method': 'ui/notifications/tool-cancelled',
                'params': {'reason': cancelledReason ?? 'no result'},
              }
            : {'jsonrpc': '2.0', 'method': 'ui/notifications/tool-result', 'params': toolResult},
      );
      return;
    }
    if (method == 'ui/notifications/size-changed') {
      final h = p['height'];
      if (h is num && h.isFinite && h > 0) handlers.resize(h);
    }
  }

  Future<void> _request(Object id, String method, Map<String, Object?> params) async {
    final h = handlers;
    final offered =
        mcpAppRequests.contains(method) ||
        (method == 'ui/download-file' && h.downloadFile != null) ||
        (method == 'sampling/createMessage' && h.sample != null);
    if (!offered) {
      _error(
        id,
        _methodNotFound,
        'Method not found: ${method.length > 60 ? method.substring(0, 60) : method}',
      );
      return;
    }
    if (method == 'ping') {
      _send({'jsonrpc': '2.0', 'id': id, 'result': <String, Object?>{}});
      return;
    }
    if (method == 'ui/initialize') {
      _initializeSeen = true;
      final caps = params['appCapabilities'] is Map ? params['appCapabilities'] as Map : const {};
      final modes = caps['availableDisplayModes'];
      _appModes = modes is List
          ? [
              for (final m in modes)
                if (mcpAppDisplayModes.contains(m)) m as String,
            ]
          : null;
      _send({
        'jsonrpc': '2.0',
        'id': id,
        'result': {
          'protocolVersion': mcpAppProtocolVersion,
          'hostInfo': hostInfo,
          'hostCapabilities': hostCapabilities,
          'hostContext': hostContext,
        },
      });
      return;
    }
    if (!_initializeSeen) {
      _error(id, mcpAppRefused, 'The app is not initialized (send ui/initialize first)');
      return;
    }
    if (method == 'ui/request-display-mode') {
      final requested = params['mode'];
      if (!mcpAppDisplayModes.contains(requested)) {
        _error(id, _invalidParams, 'mode must be "inline", "fullscreen" or "pip"');
        return;
      }
      final current = displayMode;
      final available = hostContext['availableDisplayModes'];
      final host = available is List ? [for (final m in available) '$m'] : ['inline'];
      var mode = current;
      final ask = h.displayMode;
      if (ask != null &&
          appDisplayModeAllowed(
            requested: requested as String,
            current: current,
            host: host,
            app: _appModes,
          )) {
        try {
          final next = await ask(requested);
          mode = mcpAppDisplayModes.contains(next) ? next : current;
        } catch (_) {
          mode = displayMode;
        }
      }
      _send({
        'jsonrpc': '2.0',
        'id': id,
        'result': {'mode': mode},
      });
      return;
    }
    Future<Object?> Function() run;
    if (method == 'tools/call') {
      final name = params['name'];
      final args = params.containsKey('arguments') ? params['arguments'] : <String, Object?>{};
      if (name is! String || name.isEmpty || name.length > 128) {
        _error(id, _invalidParams, 'tools/call needs the name of a tool');
        return;
      }
      if (args is! Map) {
        _error(id, _invalidParams, 'tools/call arguments must be an object');
        return;
      }
      var size = 1 << 62;
      try {
        size = jsonEncode(args).length;
      } catch (_) {}
      if (size > mcpAppMaxArgsChars) {
        _error(id, _invalidParams, 'tools/call arguments are too large');
        return;
      }
      run = () => handlers.callTool(name, args.cast<String, Object?>());
    } else if (method == 'ui/download-file') {
      final file = appDownloadOf(params);
      if (file is String) {
        _error(id, _invalidParams, file);
        return;
      }
      final save = h.downloadFile!;
      run = () async => await save(file as AppDownload) ? <String, Object?>{} : {'isError': true};
    } else if (method == 'sampling/createMessage') {
      final sample = h.sample!;
      run = () => sample(params);
    } else if (method == 'ui/open-link') {
      final link = appLinkOf(params['url']);
      if (link == null) {
        _error(id, _invalidParams, 'Invalid URL: only http(s) links without credentials');
        return;
      }
      run = () async {
        if (!await handlers.openLink(link)) {
          throw McpAppRpcError(mcpAppRefused, 'Link opening denied by user');
        }
        return <String, Object?>{};
      };
    } else {
      final text = params['role'] == 'user' ? appMessageTextOf(params['content']) : null;
      if (text == null) {
        _error(
          id,
          _invalidParams,
          'Invalid message format: one user text, not empty, not too long',
        );
        return;
      }
      run = () async {
        if (!await handlers.message(text)) {
          throw McpAppRpcError(mcpAppRefused, 'Message sending denied');
        }
        return <String, Object?>{};
      };
    }
    final cap = maxInFlight ?? mcpAppMaxInFlight;
    if (_inFlight >= cap) {
      _error(id, mcpAppRefused, 'Too many requests of this app are waiting');
      return;
    }
    _inFlight += 1;
    try {
      final result = await run();
      _send({'jsonrpc': '2.0', 'id': id, 'result': result});
    } catch (err) {
      final code = err is McpAppRpcError ? err.code : mcpAppRefused;
      final message = err is McpAppRpcError ? err.message : _messageOf(err);
      _error(id, code, message.length > 300 ? message.substring(0, 300) : message);
    } finally {
      _inFlight -= 1;
    }
  }
}

String _messageOf(Object err) {
  try {
    final dynamic d = err;
    final m = d.message;
    if (m is String) return m;
  } catch (_) {}
  return '$err';
}

/// What this host tells an app it can do (`hostCapabilities` of `ui/initialize`): only what it
/// does. `downloadFile` and `sampling` only when the host turned them on.
Map<String, Object?> mcpAppHostCapabilities([
  Map<String, Object?>? csp,
  bool downloadFile = false,
  bool sampling = false,
]) => {
  'openLinks': <String, Object?>{},
  'serverTools': <String, Object?>{},
  'message': {'text': <String, Object?>{}},
  if (downloadFile) 'downloadFile': <String, Object?>{},
  if (sampling) 'sampling': <String, Object?>{},
  'sandbox': {'permissions': <String, Object?>{}, 'csp': grantedAppCsp(csp)},
};

/// Whether a display mode an app asks for may be given: `inline` always; any other only when the
/// host offers it AND the app declared it.
bool appDisplayModeAllowed({
  required String requested,
  required String current,
  required List<String> host,
  required List<String>? app,
}) =>
    requested == current ||
    requested == 'inline' ||
    (host.contains(requested) && (app?.contains(requested) ?? false));

// ── Downloads ──

/// A file an app asks to save: at most this many bytes.
const mcpAppMaxDownloadBytes = 20 * 1024 * 1024;

/// A saved file's name: at most this many characters (the extension kept).
const mcpAppMaxFileNameChars = 100;

/// Extensions this host never saves.
const mcpAppRefusedDownloadExtensions = [
  'exe', 'com', 'bat', 'cmd', 'scr', 'pif', 'msi', 'msp', 'mst', 'msc', 'cpl', 'dll', 'sys', //
  'ps1', 'psm1', 'psd1', 'vbs', 'vbe', 'js', 'jse', 'mjs', 'cjs', 'wsf', 'wsh', 'ws', 'hta', //
  'jar', 'jnlp', 'lnk', 'reg', 'inf', 'scf', 'url', 'website', 'application', 'gadget', 'sh', //
  'bash', 'zsh', 'csh', 'ksh', 'command', 'tool', 'app', 'pkg', 'mpkg', 'dmg', 'deb', 'rpm', //
  'apk', 'xapk', 'appimage', 'run', 'bin', 'elf', 'out', 'py', 'pyw', 'pyz', 'pl', 'rb', 'php', //
  'html', 'htm', 'xhtml', 'xht', 'shtml', 'mht', 'mhtml', 'svg', 'svgz', 'xml', 'xsl', 'xslt', //
  'webloc', 'desktop', 'iso', 'img', 'vhd', 'vhdx', 'library-ms', 'settingcontent-ms',
];

/// Types this host never saves, and any `…+xml`.
const mcpAppRefusedDownloadTypes = [
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'application/xml',
  'text/xml',
  'text/javascript',
  'application/javascript',
  'application/ecmascript',
  'application/x-javascript',
  'application/x-msdownload',
  'application/x-msdos-program',
  'application/x-msi',
  'application/x-ms-installer',
  'application/vnd.microsoft.portable-executable',
  'application/x-executable',
  'application/x-elf',
  'application/x-sh',
  'application/x-shellscript',
  'application/x-csh',
  'application/java-archive',
  'application/x-java-jnlp-file',
  'application/hta',
  'application/x-apple-diskimage',
  'application/vnd.android.package-archive',
  'application/x-python-code',
  'text/x-python',
  'application/x-httpd-php',
];

final _mime = RegExp(r'^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$');

/// A declared type as a bare MIME type, or null when it is not one.
String? appMimeTypeOf(Object? value) {
  if (value is! String) return null;
  final type = value.split(';').first.trim().toLowerCase();
  return _mime.hasMatch(type) ? type : null;
}

final _reservedName = RegExp(r'^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$', caseSensitive: false);

String _decodeURIComponent(String s) {
  // JavaScript's decodeURIComponent: throws on a malformed escape (the caller keeps the text).
  final bytes = <int>[];
  for (var i = 0; i < s.length;) {
    final c = s.codeUnitAt(i);
    if (c == 0x25) {
      if (i + 2 >= s.length) throw const FormatException();
      final hex = s.substring(i + 1, i + 3);
      if (!RegExp(r'^[0-9a-fA-F]{2}$').hasMatch(hex)) throw const FormatException();
      bytes.add(int.parse(hex, radix: 16));
      i += 3;
    } else {
      bytes.addAll(utf8.encode(String.fromCharCode(c)));
      i += 1;
    }
  }
  return utf8.decode(bytes);
}

/// The name a file is saved under (see the TypeScript `appFileNameOf`).
String appFileNameOf(Object? value) {
  var name = value is String ? (value.length > 2048 ? value.substring(0, 2048) : value) : '';
  name = name.replaceFirst(RegExp(r'[?#][\s\S]*$'), '');
  name = name.split(RegExp(r'[\\/]')).last;
  try {
    name = _decodeURIComponent(name);
  } catch (_) {
    // not percent-encoded: as it is
  }
  name = name
      .split(RegExp(r'[\\/]'))
      .last
      .replaceAll(_hidden, '')
      .replaceAll(RegExp('[<>:"|?*\\u0000-\\u001f\\u007f]'), '_')
      .replaceAll(RegExp(r'\s+'), ' ')
      .replaceFirst(RegExp(r'^[.\s]+'), '')
      .replaceFirst(RegExp(r'[.\s]+$'), '');
  if (_reservedName.hasMatch(name)) name = '_$name';
  if (name.length > mcpAppMaxFileNameChars) {
    final dot = name.lastIndexOf('.');
    final ext = dot > 0 && name.length - dot <= 16 ? name.substring(dot) : '';
    name =
        name
            .substring(0, mcpAppMaxFileNameChars - ext.length)
            .replaceFirst(RegExp(r'[.\s]+$'), '') +
        ext;
  }
  return name.isEmpty ? 'download' : name;
}

/// The extension of a (sanitized) file name, lowercased, without the dot; '' when none.
String appFileExtensionOf(String name) {
  final dot = name.lastIndexOf('.');
  return dot > 0 ? name.substring(dot + 1).toLowerCase() : '';
}

/// Why a file may not be saved, or null when it may.
String? appDownloadRefusal(String name, [String? mimeType]) {
  final ext = appFileExtensionOf(name);
  if (mcpAppRefusedDownloadExtensions.contains(ext)) return '“.$ext” files are not saved';
  final type = appMimeTypeOf(mimeType);
  if (type != null && (mcpAppRefusedDownloadTypes.contains(type) || type.endsWith('+xml'))) {
    return '$type files are not saved';
  }
  return null;
}

final _uriLine = RegExp('^[^\\u0000-\\u001f\\u007f\\s]{1,2048}\$');

Object _bytesOfBase64(String blob, int maxBytes) {
  if (blob.length > (maxBytes * 4 / 3).ceil() + 4) return 'the file is larger than $maxBytes bytes';
  if (!RegExp(r'^[A-Za-z0-9+/\s]*={0,2}\s*$').hasMatch(blob)) return 'blob must be base64';
  return jsAtob(blob.replaceAll(RegExp(r'\s+'), '')) ?? 'blob must be base64';
}

/// The bytes JavaScript's `atob` gives (forgiving-base64 decode), or null where it throws.
Uint8List? jsAtob(String input) {
  var s = input.replaceAll(RegExp('[\t\n\f\r ]'), '');
  if (s.length % 4 == 0) s = s.replaceFirst(RegExp(r'==?$'), '');
  if (s.length % 4 == 1 || !RegExp(r'^[A-Za-z0-9+/]*$').hasMatch(s)) return null;
  final out = <int>[];
  var buffer = 0, bits = 0;
  for (final c in s.codeUnits) {
    final v = c >= 65 && c <= 90
        ? c - 65
        : c >= 97 && c <= 122
        ? c - 71
        : c >= 48 && c <= 57
        ? c + 4
        : c == 43
        ? 62
        : 63;
    buffer = ((buffer << 6) | v) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.add((buffer >> bits) & 0xff);
    }
  }
  return Uint8List.fromList(out);
}

/// What `ui/download-file` asks for, checked - or why not (a message for the app).
Object appDownloadOf(Object? params, [int maxBytes = mcpAppMaxDownloadBytes]) {
  final contents = params is Map ? params['contents'] : null;
  if (contents is! List || contents.isEmpty) return 'contents must list the file';
  if (contents.length > 1) return 'One file per request';
  final item = contents.first;
  if (item is! Map) return 'Invalid content';
  if (item['type'] == 'resource') {
    final r = item['resource'];
    if (r is! Map || r['uri'] is! String || !_uriLine.hasMatch(r['uri'] as String)) {
      return 'Invalid content: resource.uri names the file';
    }
    final name = appFileNameOf(r['uri']);
    final mimeType = appMimeTypeOf(r['mimeType']);
    final refused = appDownloadRefusal(name, mimeType);
    if (refused != null) return 'Policy violation: $refused';
    Object bytes;
    if (r['text'] is String) {
      final text = r['text'] as String;
      bytes = text.length > maxBytes
          ? 'the file is larger than $maxBytes bytes'
          : Uint8List.fromList(utf8.encode(text));
    } else if (r['blob'] is String) {
      bytes = _bytesOfBase64(r['blob'] as String, maxBytes);
    } else {
      return 'Invalid content: text or blob';
    }
    if (bytes is String) return 'Invalid content: $bytes';
    final data = Uint8List.fromList(bytes as List<int>);
    if (data.length > maxBytes) return 'Invalid content: the file is larger than $maxBytes bytes';
    return AppDownload.embedded(name: name, mimeType: mimeType, bytes: data);
  }
  if (item['type'] == 'resource_link') {
    final uri = item['uri'];
    if (uri is! String || !_uriLine.hasMatch(uri)) {
      return 'Invalid content: a resource_link needs a URI';
    }
    final fromUri = appFileNameOf(uri);
    final name = fromUri != 'download' || item['name'] is! String
        ? fromUri
        : appFileNameOf(item['name']);
    final mimeType = appMimeTypeOf(item['mimeType']);
    final refused = appDownloadRefusal(name, mimeType);
    if (refused != null) return 'Policy violation: $refused';
    return AppDownload.link(uri: uri, name: name, mimeType: mimeType);
  }
  return 'Invalid content: a resource or a resource_link';
}

/// A file ready to be put to the user: its name, type, bytes, and where the bytes came from.
class AppReadyDownload {
  const AppReadyDownload({
    required this.name,
    this.mimeType,
    required this.bytes,
    required this.source,
  });
  final String name;
  final String? mimeType;
  final Uint8List bytes;

  /// `embedded` | `link`.
  final String source;
}

/// How a linked file is read: `resources/read` on the app's OWN server.
typedef AppResourceReader =
    Future<({String? mimeType, List<int> bytes})> Function(String server, String uri, int maxBytes);

/// The bytes of a checked file: an embedded one as it came; a linked one read from [server] - the
/// app's own - through [read] (never a fetch of its URI), at most [maxBytes], and the type the
/// SERVER gives it judged again. Throws an [McpAppRpcError] for the app.
Future<AppReadyDownload> resolveAppDownload(
  AppDownload file,
  String server,
  AppResourceReader? read, [
  int maxBytes = mcpAppMaxDownloadBytes,
]) async {
  if (file.kind == 'embedded') {
    return AppReadyDownload(
      name: file.name,
      mimeType: file.mimeType,
      bytes: file.bytes!,
      source: 'embedded',
    );
  }
  if (read == null) throw McpAppRpcError(mcpAppRefused, 'This host cannot read a linked file');
  ({String? mimeType, List<int> bytes}) got;
  try {
    got = await read(server, file.uri!, maxBytes);
  } catch (err) {
    final why = _messageOf(err);
    throw McpAppRpcError(
      mcpAppRefused,
      'Invalid content: ${why.length > 200 ? why.substring(0, 200) : why}',
    );
  }
  if (got.bytes.length > maxBytes) {
    throw McpAppRpcError(_invalidParams, 'Invalid content: larger than $maxBytes bytes');
  }
  final mimeType = appMimeTypeOf(got.mimeType) ?? file.mimeType;
  final refused = appDownloadRefusal(file.name, mimeType);
  if (refused != null) throw McpAppRpcError(_invalidParams, 'Policy violation: $refused');
  return AppReadyDownload(
    name: file.name,
    mimeType: mimeType,
    bytes: Uint8List.fromList(got.bytes),
    source: 'link',
  );
}

/// The error an app is told when the agent did not answer its sampling request: the core's
/// `AppSamplingError` carries its JSON-RPC code; anything else is a refusal.
McpAppRpcError appSamplingErrorOf(Object err) {
  if (err is McpAppRpcError) return err;
  final message = _messageOf(err);
  final shown = message.length > 300 ? message.substring(0, 300) : message;
  return err is AppSamplingError
      ? McpAppRpcError(err.rpcCode, shown)
      : McpAppRpcError(mcpAppRefused, shown);
}

// ── An app on an origin of its own: the sandbox proxy ──

/// The placeholder for the server's name in the sandbox URL.
const mcpAppSandboxServer = '{server}';
const mcpAppSandboxTimeoutMs = 5000;
const mcpAppSandboxGraceMs = 1000;

/// The sandbox flags of the shell's frame and of the proxy's.
const mcpAppSandboxFrameTokens = 'allow-scripts allow-same-origin';

final _dnsLabel = RegExp(r'^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$');
const _loopbackHosts = ['localhost', '127.0.0.1'];
final _safePath = RegExp(r'^/[A-Za-z0-9\-._~/%]*$');

/// Where an app of [server] runs, for a host page on [pageOrigin]: the sandbox's origin and base
/// URL (`ok`), or why not (`reason`: `invalid`, `insecure`, `same-origin`, `no-page-origin`,
/// `server-name`).
({bool ok, String? origin, String? base, String? reason}) mcpAppSandboxTarget(
  String? url,
  String server,
  String? pageOrigin,
) {
  ({bool ok, String? origin, String? base, String? reason}) no(String r) =>
      (ok: false, origin: null, base: null, reason: r);
  final template = url;
  if (template == null || template.isEmpty || template.length > 2048) return no('invalid');
  final parts = template.split(mcpAppSandboxServer);
  if (parts.length > 2) return no('invalid');
  var raw = template;
  if (parts.length == 2) {
    final authority =
        RegExp(
          r'^[a-z][a-z0-9+.-]*://([^/?#]*)',
          caseSensitive: false,
        ).firstMatch(template)?.group(1) ??
        '';
    if (!authority.replaceFirst(RegExp(r':\d*$'), '').contains(mcpAppSandboxServer)) {
      return no('invalid');
    }
    if (!_dnsLabel.hasMatch(server)) return no('server-name');
    raw = template.replaceFirst(mcpAppSandboxServer, server);
  }
  if (RegExp(r'[?#\s]').hasMatch(raw)) return no('invalid');
  final href = whatwgHref(raw);
  if (href == null) return no('invalid');
  final m = RegExp(
    r'^([a-z][a-z0-9+.-]*:)//(?:([^@/]*)@)?(\[[^\]]*\]|[^/:]*)(?::(\d+))?(/.*)?$',
  ).firstMatch(href);
  if (m == null) return no('invalid');
  final protocol = m.group(1)!;
  final hostname = m.group(3)!;
  final loopback = _loopbackHosts.contains(hostname);
  if (protocol != 'https:' && !(protocol == 'http:' && loopback)) return no('insecure');
  if (m.group(2) != null || hostname.isEmpty) return no('invalid');
  if (!hostname.split('.').every(_dnsLabel.hasMatch)) {
    return no(parts.length == 2 ? 'server-name' : 'invalid');
  }
  final pathname = m.group(5) ?? '/';
  if (!_safePath.hasMatch(pathname)) return no('invalid');
  if (pageOrigin == null || pageOrigin.isEmpty || pageOrigin == 'null') {
    return no('no-page-origin');
  }
  final port = m.group(4);
  final origin = '$protocol//$hostname${port != null ? ':$port' : ''}';
  if (origin == pageOrigin) return no('same-origin');
  return (
    ok: true,
    origin: origin,
    base: '$origin${pathname.replaceFirst(RegExp(r'(?<!/)/+$'), '')}',
    reason: null,
  );
}

/// The proxy page's URL for an app's declared origins (`<base>/<policy>`), or null if too long.
String? mcpAppSandboxProxyUrl(String base, [Map<String, Object?>? csp]) {
  final granted = grantedAppCsp(csp);
  final token = mcpAppPolicyToken(
    connect: (granted['connectDomains']! as List).cast<String>(),
    resources: (granted['resourceDomains']! as List).cast<String>(),
  );
  return token == null ? null : '$base/$token';
}

final _proxyUrl = RegExp(r'^https?://[A-Za-z0-9.-]+(?::\d{1,5})?/[A-Za-z0-9\-._~/%]*$');

/// The policy of the shell: no script at all, and frames from the proxy's exact URL only.
String mcpAppSandboxShellCsp(String proxyUrl) => [
  "default-src 'none'",
  "script-src 'none'",
  "style-src 'unsafe-inline'",
  'frame-src $proxyUrl',
  "child-src 'none'",
  "worker-src 'none'",
  "object-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

String _schemeMeta(String? s) => s != null ? '<meta name="color-scheme" content="$s">' : '';
String _schemeCss(String? s) => s != null ? ':root{color-scheme:$s}' : '';
String _schemeOfFrame(String? s) => s != null ? ';color-scheme:$s' : '';

/// The shell: its policy first, one frame of the proxy page, no script, nothing of the app.
/// Throws on a URL that is not a proxy URL this package builds.
String buildMcpAppSandboxShell(String proxyUrl, [String? scheme]) {
  if (!_proxyUrl.hasMatch(proxyUrl)) throw ArgumentError('not a sandbox proxy URL');
  final s = mcpAppColorScheme(scheme);
  final src = s != null ? '$proxyUrl?$mcpAppSchemeParam=$s' : proxyUrl;
  return '<!doctype html><html><head>'
      '${cspMetaTag(mcpAppSandboxShellCsp(proxyUrl))}'
      '${_schemeMeta(s)}'
      '<style>${_schemeCss(s)}html,body{margin:0;height:100%;overflow:hidden;background:transparent}'
      'iframe{display:block;border:0;width:100%;height:100%${_schemeOfFrame(s)}}</style></head><body>'
      '<iframe id="proxy" sandbox="$mcpAppSandboxFrameTokens" referrerpolicy="no-referrer" '
      'src="${escapeAttribute(src)}"></iframe></body></html>';
}

/// The page's side of the sandbox proxy, without a frame: which messages are the proxy's, the
/// handshake, and every post to the sandbox origin. A message is the proxy's only when it comes
/// from the proxy's window AND from the sandbox origin (the caller passes [fromProxy]). The first
/// `sandbox-proxy-ready` is answered with the app; another one means the proxy page was loaded
/// again - by the app - and the link breaks (`broken`: stop the app).
class McpAppSandboxLink {
  McpAppSandboxLink({required this.origin, required this.html, this.csp, required this.post});
  final String origin;
  final String html;
  final Map<String, Object?>? csp;

  /// Post to the proxy's window, always with the sandbox origin as the target.
  final void Function(Object? message, String targetOrigin) post;

  String _state = 'waiting';
  bool get ready => _state == 'loaded';
  bool get broken => _state == 'broken';

  /// Whether a message is the proxy's: its window ([fromProxy]) and the sandbox origin.
  bool accepts({required bool fromProxy, required String eventOrigin}) =>
      fromProxy && eventOrigin == origin;

  /// `drop` | `ready` | `broken` | `app`.
  String receive({required bool fromProxy, required String eventOrigin, required Object? data}) {
    if (_state == 'broken' ||
        _state == 'closed' ||
        !accepts(fromProxy: fromProxy, eventOrigin: eventOrigin)) {
      return 'drop';
    }
    if (isMcpAppSandboxMessage(data)) {
      final d = data as Map;
      if (d['jsonrpc'] != '2.0' || d['method'] != mcpAppSandboxProxyReady) return 'drop';
      if (_state == 'loaded') {
        _state = 'broken';
        return 'broken';
      }
      _state = 'loaded';
      post({
        'jsonrpc': '2.0',
        'method': mcpAppSandboxResourceReady,
        'params': {'html': html, 'csp': grantedAppCsp(csp)},
      }, origin);
      return 'ready';
    }
    return _state == 'loaded' ? 'app' : 'drop';
  }

  /// Send a message to the app, through the proxy, to the sandbox origin. Nothing once broken.
  void send(Object? message) {
    if (_state == 'loaded') post(message, origin);
  }

  void close() {
    if (_state != 'broken') _state = 'closed';
  }
}

// ── prompt-arming.ts ──

/// How long a button must have been shown, still, before it takes a click.
const promptArmMs = 500;

/// Input protection for the buttons that SAY YES to an MCP App: armed only once it has been on
/// screen, in one place, for [delayMs]; disarmed the moment it moves, is covered, leaves the
/// screen or the page is hidden. A click counts only when it is armed now AND began while armed.
class PromptArming {
  PromptArming([int delayMs = promptArmMs]) : _delay = delayMs >= 0 ? delayMs : promptArmMs;
  final int _delay;
  String? _where;
  num _since = 0;
  num _armedAt = double.infinity;
  num _downAt = double.negativeInfinity;
  String _key = 'none';
  num _keyAt = double.negativeInfinity;

  bool get armed => _armedAt != double.infinity;

  /// One look at the button: where it is (any string that changes when it moves), or null when it
  /// is not shown. Returns [armed].
  bool sample(String? where, num now) {
    if (where == null || where != _where) {
      _where = where;
      _since = now;
      _armedAt = double.infinity;
      return false;
    }
    if (_armedAt == double.infinity && now - _since >= _delay) _armedAt = now;
    return _armedAt != double.infinity;
  }

  void pointerDown(num at) => _downAt = at;

  /// A key went down on the button. False: swallow it - it must not act.
  bool keyDown({required String key, required bool repeat, required num at}) {
    if (key != 'Enter' && key != ' ' && key != 'Spacebar') return true;
    if (repeat || at < _armedAt) {
      _key = 'blocked';
      _keyAt = at;
      return false;
    }
    _key = 'counts';
    _keyAt = at;
    return true;
  }

  /// A click reached the button (`detail` > 0 for a pointer's). True: it may act.
  bool click(int detail, num now) {
    final armedNow = _armedAt <= now;
    final ok = detail > 0
        ? armedNow && _downAt >= _armedAt
        : armedNow && (_key == 'none' || (_key == 'counts' && _keyAt >= _armedAt));
    _downAt = double.negativeInfinity;
    _key = 'none';
    return ok;
  }
}

// ── URLs as a browser writes them ──

/// The href a WHATWG URL parser gives an absolute http(s) URL - lowercased scheme and host, an
/// internationalised host in punycode, the default port dropped, an empty path as `/`, what a
/// browser percent-encodes encoded - or null when it does not parse as one. STRICTER than a
/// browser, never looser: where this port cannot be sure it writes what a browser writes (an IPv4
/// address in another notation, `.` / `..` segments, a host name with characters an IDNA mapping
/// would change), it answers null - such a link is refused, never shown differently.
String? whatwgHref(String input) {
  final trimmed = input
      .replaceFirst(RegExp(r'^[\x00-\x20]+'), '')
      .replaceFirst(RegExp(r'[\x00-\x20]+$'), '');
  final noTabs = trimmed.replaceAll(RegExp('[\t\n\r]'), '');
  final m = RegExp(r'^([a-zA-Z][a-zA-Z0-9+.-]*):(.*)$', dotAll: true).firstMatch(noTabs);
  if (m == null) return null;
  final scheme = m.group(1)!.toLowerCase();
  if (scheme != 'http' && scheme != 'https') return null;
  var rest = m.group(2)!;
  // Before the query, a backslash is a slash (a special scheme).
  final q = RegExp(r'[?#]').firstMatch(rest)?.start ?? rest.length;
  rest = rest.substring(0, q).replaceAll(_bs, '/') + rest.substring(q);
  rest = rest.replaceFirst(RegExp(r'^/*'), '');
  final end = RegExp(r'[/?#]').firstMatch(rest)?.start ?? rest.length;
  var authority = rest.substring(0, end);
  final tail = rest.substring(end);
  var userinfo = '';
  final at = authority.lastIndexOf('@');
  if (at >= 0) {
    final info = authority.substring(0, at);
    authority = authority.substring(at + 1);
    if (info.isNotEmpty && info != ':') {
      if (RegExp(r'[^A-Za-z0-9\-._~!$&()*+,;=:%]').hasMatch(info)) return null;
      userinfo = '${info.endsWith(':') ? info.substring(0, info.length - 1) : info}@';
    }
  }
  final pm = RegExp(r'^(.*?)(?::([0-9]*))?$').firstMatch(authority)!;
  final host = pm.group(1)!;
  var port = pm.group(2);
  if (host.isEmpty) return null;
  final ascii = _toAsciiHost(host);
  if (ascii == null) return null;
  if (port != null && port.isNotEmpty) {
    final n = int.tryParse(port);
    if (n == null || n > 65535) return null;
    port = (scheme == 'http' && n == 80) || (scheme == 'https' && n == 443) ? null : '$n';
  } else {
    port = null;
  }
  final hash = tail.indexOf('#');
  final beforeHash = hash < 0 ? tail : tail.substring(0, hash);
  final fragment = hash < 0 ? null : tail.substring(hash + 1);
  final qi = beforeHash.indexOf('?');
  var path = qi < 0 ? beforeHash : beforeHash.substring(0, qi);
  final query = qi < 0 ? null : beforeHash.substring(qi + 1);
  if (path.isEmpty) path = '/';
  final dots = RegExp(r'^(?:\.|%2e){1,2}$', caseSensitive: false);
  if (path.split('/').any(dots.hasMatch)) return null;
  return '$scheme://$userinfo$ascii${port != null ? ':$port' : ''}'
      '${_encode(path, ' "<>`{}')}'
      '${query == null ? '' : '?${_encode(query, ' "#<>\'')}'}'
      '${fragment == null ? '' : '#${_encode(fragment, ' "<>`')}'}';
}

const _bs = '\\';

String _encode(String s, String set) {
  final out = StringBuffer();
  for (final r in s.runes) {
    final c = String.fromCharCode(r);
    if (r < 0x20 || r > 0x7e || set.contains(c)) {
      for (final b in utf8.encode(c)) {
        out.write('%${b.toRadixString(16).toUpperCase().padLeft(2, '0')}');
      }
    } else {
      out.write(c);
    }
  }
  return out.toString();
}

final _asciiHost = RegExp(r'^[a-z0-9_-]+(?:\.[a-z0-9_-]+)*\.?$');
final _ipv4 = RegExp(r'^(?:0|[1-9][0-9]{0,2})(?:\.(?:0|[1-9][0-9]{0,2})){3}$');
final _numericLast = RegExp(r'(?:^|\.)(?:[0-9]+|0x[0-9a-f]*)$');

String? _toAsciiHost(String host) {
  if (host.startsWith('[')) {
    // An IPv6 literal: only in the compressed, lowercase form a browser writes.
    return RegExp(r'^\[[0-9a-f:]+\]$').hasMatch(host) ? host : null;
  }
  if (host.contains('%')) return null;
  // Characters IDNA maps or treats as dots, combining marks (no NFC here): not sure, refused.
  if (RegExp('[\u3002\uff0e\uff61\uff00-\uffef\u0300-\u036f\u200b-\u200f\u00ad]').hasMatch(host)) {
    return null;
  }
  final ascii = host
      .toLowerCase()
      .split('.')
      .map((label) => RegExp(r'^[\x00-\x7f]*$').hasMatch(label) ? label : 'xn--${_punycode(label)}')
      .join('.');
  if (!_asciiHost.hasMatch(ascii)) return null;
  final bare = ascii.endsWith('.') ? ascii.substring(0, ascii.length - 1) : ascii;
  if (_numericLast.hasMatch(bare)) {
    return _ipv4.hasMatch(ascii) && ascii.split('.').every((p) => int.parse(p) <= 255)
        ? ascii
        : null;
  }
  return ascii;
}

String _punycode(String input) {
  const base = 36, tMin = 1, tMax = 26, skew = 38, damp = 700, initialBias = 72;
  final cps = input.runes.toList();
  final out = StringBuffer();
  for (final c in cps) {
    if (c < 0x80) out.writeCharCode(c);
  }
  var h = out.length;
  final b = h;
  if (b > 0) out.write('-');
  var n = 128, delta = 0, bias = initialBias;
  int adapt(int delta, int numPoints, bool first) {
    delta = first ? delta ~/ damp : delta ~/ 2;
    delta += delta ~/ numPoints;
    var k = 0;
    while (delta > ((base - tMin) * tMax) ~/ 2) {
      delta ~/= base - tMin;
      k += base;
    }
    return k + (base - tMin + 1) * delta ~/ (delta + skew);
  }

  String digit(int d) => String.fromCharCode(d < 26 ? 97 + d : 22 + d);
  while (h < cps.length) {
    var m = 0x7fffffff;
    for (final c in cps) {
      if (c >= n && c < m) m = c;
    }
    delta += (m - n) * (h + 1);
    n = m;
    for (final c in cps) {
      if (c < n) delta++;
      if (c == n) {
        var q = delta;
        for (var k = base; ; k += base) {
          final t = k <= bias ? tMin : (k >= bias + tMax ? tMax : k - bias);
          if (q < t) break;
          out.write(digit(t + (q - t) % (base - t)));
          q = (q - t) ~/ (base - t);
        }
        out.write(digit(q));
        bias = adapt(delta, h + 1, h == b);
        delta = 0;
        h++;
      }
    }
    delta++;
    n++;
  }
  return out.toString();
}
