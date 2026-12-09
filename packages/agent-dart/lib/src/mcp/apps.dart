// MCP Apps (the `io.modelcontextprotocol/ui` extension, stable revision 2026-01-26): a port of the
// browser core's `mcp/apps.ts`, word for word. A tool of an MCP server declares an HTML user
// interface (`_meta.ui.resourceUri`, a `ui://` resource); the host reads it with `resources/read`
// and shows it next to the tool's result in a sandboxed frame. Everything here is third-party data
// from the server, so every function is a guard: the tool's link to its app and who may call it,
// the `resources/read` answer (the URI, the extension's MIME type, a size cap, `text` or base64
// `blob`) and the resource's metadata cleaned (CSP origins that are origins and nothing else, the
// permissions it asks for - reported, never granted), what of a tool's result is handed to the
// app. The HTML never reaches the model: it is not part of a tool result, an event or a log.

import 'dart:convert';

/// The extension's identifier: declared under `capabilities.extensions` in the handshake.
const mcpAppsExtension = 'io.modelcontextprotocol/ui';

/// The one content type of the stable revision (`text/html` with the `mcp-app` profile).
const mcpAppMimeType = 'text/html;profile=mcp-app';

/// An app's HTML above this many characters is refused.
const mcpAppMaxHtmlChars = 2000000;

/// A tool result above this many characters (as JSON) is not handed to its app.
const mcpAppMaxResultChars = 512000;

/// At most this many origins per CSP list of a resource; the rest are refused.
const mcpAppMaxDomains = 32;

const _maxUriChars = 2048;

/// The specification's default when a tool says nothing: the model and the app.
const mcpAppDefaultVisibility = ['model', 'app'];

/// The origins an app's resource declared, after cleaning.
class McpAppCsp {
  const McpAppCsp({
    this.connectDomains = const [],
    this.resourceDomains = const [],
    this.frameDomains = const [],
    this.baseUriDomains = const [],
  });
  final List<String> connectDomains;
  final List<String> resourceDomains;
  final List<String> frameDomains;
  final List<String> baseUriDomains;

  List<String> operator [](String list) => switch (list) {
    'connectDomains' => connectDomains,
    'resourceDomains' => resourceDomains,
    'frameDomains' => frameDomains,
    _ => baseUriDomains,
  };

  Map<String, Object?> toJson() => {
    'connectDomains': connectDomains,
    'resourceDomains': resourceDomains,
    'frameDomains': frameDomains,
    'baseUriDomains': baseUriDomains,
  };
}

/// An app's document, read from the server that declared it and checked.
class McpAppResource {
  const McpAppResource({
    required this.server,
    required this.uri,
    required this.html,
    required this.csp,
    required this.refusedDomains,
    required this.permissions,
    this.prefersBorder,
    this.domain,
  });
  final String server;
  final String uri;

  /// The app's HTML. Third-party code: frame it, never put it in a page or a model's context.
  final String html;
  final McpAppCsp csp;
  final List<String> refusedDomains;

  /// What it asked for (`camera`, `microphone`, `geolocation`, `clipboardWrite`); never granted.
  final Set<String> permissions;
  final bool? prefersBorder;
  final String? domain;
}

/// What a tool declares about apps.
class McpAppToolMeta {
  const McpAppToolMeta({this.resourceUri, required this.visibility, this.refusedUri});
  final String? resourceUri;
  final List<String> visibility;
  final String? refusedUri;
}

final _control = RegExp('[\u0000-\u001f\u007f]');

/// A `ui://` URI this package will read: text, short, no control characters.
bool isMcpAppUri(Object? value) =>
    value is String &&
    value.startsWith('ui://') &&
    value.length > 'ui://'.length &&
    value.length <= _maxUriChars &&
    !_control.hasMatch(value);

/// The tool's app and who may call it. `_meta.ui.resourceUri` wins over the deprecated flat
/// `_meta["ui/resourceUri"]`. `visibility` defaults to both; unknown entries are dropped.
McpAppToolMeta mcpAppToolMeta(Map<String, Object?> tool) {
  final meta = tool['_meta'] is Map ? tool['_meta'] as Map : const {};
  final ui = meta['ui'] is Map ? meta['ui'] as Map : const {};
  final declared = ui.containsKey('resourceUri') ? ui['resourceUri'] : meta['ui/resourceUri'];
  final raw = ui['visibility'] is List ? ui['visibility'] as List : null;
  final named = raw?.where((v) => v == 'model' || v == 'app').map((v) => v as String).toList();
  final visibility = named != null && named.isNotEmpty
      ? named.toSet().toList()
      : [...mcpAppDefaultVisibility];
  if (declared == null) return McpAppToolMeta(visibility: visibility);
  if (isMcpAppUri(declared)) {
    return McpAppToolMeta(resourceUri: declared as String, visibility: visibility);
  }
  return McpAppToolMeta(
    visibility: visibility,
    refusedUri: declared is String
        ? (declared.length > 200 ? declared.substring(0, 200) : declared)
        : _typeOf(declared),
  );
}

String _typeOf(Object? v) => switch (v) {
  null => 'undefined',
  bool() => 'boolean',
  num() => 'number',
  String() => 'string',
  _ => 'object',
};

/// Whether a content type is the extension's: `text/html` with `profile=mcp-app`, any case, with
/// or without spaces or quotes; `charset=utf-8` may come along, nothing else.
bool isMcpAppMimeType(Object? value) {
  if (value is! String || value.length > 200) return false;
  final parts = value.split(';').map((p) => p.trim().toLowerCase()).toList();
  if (parts.first != 'text/html') return false;
  var profile = false;
  for (final p in parts.skip(1)) {
    final eq = p.indexOf('=');
    if (eq < 0) return false;
    final key = p.substring(0, eq).trim();
    var val = p.substring(eq + 1).trim();
    final q = RegExp(r'^"(.*)"$').firstMatch(val);
    if (q != null) val = q.group(1)!;
    if (key == 'profile' && val == 'mcp-app') {
      profile = true;
    } else if (key == 'charset' && val == 'utf-8') {
      continue;
    } else {
      return false;
    }
  }
  return profile;
}

const _label = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const _host = '(?:\\*\\.)?$_label(?:\\.$_label)*';
const _port = '(?::\\d{1,5})?';
final _secureOrigin = RegExp('^(?:https|wss)://$_host$_port\$');
final _loopbackOrigin = RegExp('^(?:http|ws)://(?:localhost|127\\.0\\.0\\.1|\\[::1\\])$_port\$');

/// One declared CSP entry as a source expression this package puts in a policy, or null. Only an
/// origin: `https://` / `wss://` (a `*.` subdomain wildcard over at least two labels), or `http://`
/// / `ws://` on loopback.
String? mcpAppOrigin(Object? entry) {
  if (entry is! String || entry.length > 300) return null;
  final value = entry.trim().toLowerCase().replaceFirst(RegExp(r'/$'), '');
  if (_secureOrigin.hasMatch(value)) {
    final host = value.replaceFirst(RegExp(r'^[a-z]+://'), '').replaceFirst(RegExp(r':\d+$'), '');
    // `*.com` would be every site of a top-level domain.
    if (host.startsWith('*.') && !host.substring(2).contains('.')) return null;
    return value;
  }
  return _loopbackOrigin.hasMatch(value) ? value : null;
}

const _domainLists = ['connectDomains', 'resourceDomains', 'frameDomains', 'baseUriDomains'];

/// The resource's declared CSP, cleaned: origins kept, everything else in `refused`.
({McpAppCsp csp, List<String> refused}) mcpAppCspOf(Object? raw) {
  final declared = raw is Map ? raw : const {};
  final refused = <String>[];
  final lists = <String, List<String>>{};
  for (final list in _domainLists) {
    final entries = declared[list] is List ? declared[list] as List : const [];
    final kept = <String>[];
    for (final entry in entries) {
      final origin = mcpAppOrigin(entry);
      if (origin != null && kept.length < mcpAppMaxDomains) {
        if (!kept.contains(origin)) kept.add(origin);
      } else {
        refused.add(
          entry is String ? (entry.length > 120 ? entry.substring(0, 120) : entry) : _typeOf(entry),
        );
      }
    }
    lists[list] = kept;
  }
  return (
    csp: McpAppCsp(
      connectDomains: lists['connectDomains']!,
      resourceDomains: lists['resourceDomains']!,
      frameDomains: lists['frameDomains']!,
      baseUriDomains: lists['baseUriDomains']!,
    ),
    refused: refused,
  );
}

const _permissions = ['camera', 'microphone', 'geolocation', 'clipboardWrite'];

/// The permissions a resource asks for: the four the specification names, nothing else.
Set<String> mcpAppPermissionsOf(Object? raw) {
  final declared = raw is Map ? raw : const {};
  return {
    for (final key in _permissions)
      if (declared[key] is Map) key,
  };
}

/// Why a `resources/read` answer is not an app this package shows.
class McpAppResourceError implements Exception {
  McpAppResourceError(this.message);
  final String message;
  @override
  String toString() => message;
}

Map<String, Object?>? _entryOf(Object? result, String uri) {
  final contents = result is Map && result['contents'] is List
      ? result['contents'] as List
      : const [];
  for (final c in contents) {
    if (c is Map && c['uri'] == uri) return c.cast<String, Object?>();
  }
  return null;
}

/// The app in a `resources/read` answer for [uri]: the entry with exactly that URI, the
/// extension's MIME type, `text` (or base64 `blob`) under [maxChars], metadata cleaned. Throws
/// [McpAppResourceError] otherwise - nothing of a refused answer is shown.
McpAppResource mcpAppResourceOf(
  String server,
  String uri,
  Object? result, [
  int maxChars = mcpAppMaxHtmlChars,
]) {
  final entry = _entryOf(result, uri);
  if (entry == null) {
    throw McpAppResourceError("the server's answer for $uri does not contain that resource");
  }
  if (!isMcpAppMimeType(entry['mimeType'])) {
    throw McpAppResourceError(
      '$uri is not an MCP App: its type is ${jsonEncode(entry['mimeType'])}, not $mcpAppMimeType',
    );
  }
  String? html;
  final text = entry['text'];
  final blob = entry['blob'];
  if (text is String) {
    if (text.length > maxChars) throw _tooLarge(uri, maxChars);
    html = text;
  } else if (blob is String) {
    // Base64 is 4 characters for 3 bytes; a UTF-8 character is at least one byte.
    if (blob.length > (maxChars * 4 / 3).ceil() + 4) throw _tooLarge(uri, maxChars);
    try {
      html = utf8.decode(base64.decode(blob.replaceAll(RegExp(r'\s+'), '')));
    } catch (_) {
      throw McpAppResourceError('$uri: its blob is not base64 UTF-8');
    }
    if (html.length > maxChars) throw _tooLarge(uri, maxChars);
  }
  if (html == null) throw McpAppResourceError('$uri has neither text nor blob');
  final m = entry['_meta'];
  final ui = m is Map && m['ui'] is Map ? m['ui'] as Map : const {};
  final cleaned = mcpAppCspOf(ui['csp']);
  final domain = ui['domain'];
  return McpAppResource(
    server: server,
    uri: uri,
    html: html,
    csp: cleaned.csp,
    refusedDomains: cleaned.refused,
    permissions: mcpAppPermissionsOf(ui['permissions']),
    prefersBorder: ui['prefersBorder'] is bool ? ui['prefersBorder'] as bool : null,
    domain: domain is String ? (domain.length > 253 ? domain.substring(0, 253) : domain) : null,
  );
}

McpAppResourceError _tooLarge(String uri, int max) =>
    McpAppResourceError('$uri is larger than $max characters');

/// The parts of a tool result an app is given (`content`, `structuredContent`, `isError`,
/// `_meta`), or null when they are more than [maxChars] as JSON or not a result at all.
Map<String, Object?>? mcpAppToolResultOf(Object? result, [int maxChars = mcpAppMaxResultChars]) {
  if (result is! Map) return null;
  final shaped = <String, Object?>{
    if (result['content'] is List) 'content': result['content'],
    if (result['structuredContent'] is Map) 'structuredContent': result['structuredContent'],
    if (result['isError'] == true) 'isError': true,
    if (result['_meta'] is Map) '_meta': result['_meta'],
  };
  int size;
  try {
    size = jsonEncode(shaped).length;
  } catch (_) {
    return null;
  }
  return size <= maxChars ? shaped : null;
}

/// What MCP Apps are for ONE server: `on`, `declined` (the server's `apps: false`) or `off`; the
/// server's setting wins over the connection's.
String mcpAppsModeOf(bool? server, bool? connection) => server == true
    ? 'on'
    : server == false
    ? 'declined'
    : connection == true
    ? 'on'
    : 'off';

/// A file an app asks the host to save, at most this many bytes.
const mcpAppMaxDownloadBytes = 20 * 1024 * 1024;

/// A resource read for a download: its bytes, as sent.
class McpAppDownloadResource {
  const McpAppDownloadResource({required this.uri, this.mimeType, required this.bytes});
  final String uri;
  final String? mimeType;
  final List<int> bytes;
}

/// The bytes of a `resources/read` answer for [uri], for a file the user is about to be asked to
/// save: `text` (as UTF-8) or base64 `blob`, at most [maxBytes]. Any MIME type.
McpAppDownloadResource mcpAppDownloadOf(
  String uri,
  Object? result, [
  int maxBytes = mcpAppMaxDownloadBytes,
]) {
  final entry = _entryOf(result, uri);
  if (entry == null) {
    throw McpAppResourceError("the server's answer for $uri does not contain that resource");
  }
  List<int>? bytes;
  final text = entry['text'];
  final blob = entry['blob'];
  if (text is String) {
    if (text.length > maxBytes) throw _tooLargeBytes(uri, maxBytes);
    bytes = utf8.encode(text);
  } else if (blob is String) {
    if (blob.length > (maxBytes * 4 / 3).ceil() + 4) throw _tooLargeBytes(uri, maxBytes);
    try {
      bytes = base64.decode(blob.replaceAll(RegExp(r'\s+'), ''));
    } catch (_) {
      throw McpAppResourceError('$uri: its blob is not base64');
    }
  }
  if (bytes == null) throw McpAppResourceError('$uri has neither text nor blob');
  if (bytes.length > maxBytes) throw _tooLargeBytes(uri, maxBytes);
  final mime = entry['mimeType'];
  return McpAppDownloadResource(
    uri: uri,
    mimeType: mime is String ? (mime.length > 200 ? mime.substring(0, 200) : mime) : null,
    bytes: bytes,
  );
}

McpAppResourceError _tooLargeBytes(String uri, int max) =>
    McpAppResourceError('$uri is larger than $max bytes');

/// A one-line summary of a resource's declared policy, for the host's log (the audit trail).
String describeMcpAppPolicy(McpAppResource resource) {
  final parts = [
    for (final list in _domainLists)
      '$list: ${resource.csp[list].isNotEmpty ? resource.csp[list].join(' ') : 'none'}',
  ];
  if (resource.permissions.isNotEmpty) {
    parts.add('permissions asked (not granted): ${resource.permissions.join(', ')}');
  }
  if (resource.refusedDomains.isNotEmpty) {
    parts.add('refused: ${resource.refusedDomains.join(' ')}');
  }
  return parts.join('; ');
}

/// A tool of a server as an app of that server sees it.
class McpAppTool {
  const McpAppTool({
    required this.name,
    required this.key,
    required this.description,
    required this.inputSchema,
    required this.readOnly,
    required this.visibility,
    this.resourceUri,
    required this.serverId,
  });

  /// The server's own name for the tool.
  final String name;

  /// The name the agent's consent rules match: the mounted key, or one of its own.
  final String key;
  final String description;
  final Object? inputSchema;
  final bool readOnly;
  final List<String> visibility;
  final String? resourceUri;

  /// The server's identity on THIS connection - opaque, never its address: what an app's "always
  /// allow" is kept under.
  final String serverId;

  McpAppTool withKey(String k) => McpAppTool(
    name: name,
    key: k,
    description: description,
    inputSchema: inputSchema,
    readOnly: readOnly,
    visibility: visibility,
    resourceUri: resourceUri,
    serverId: serverId,
  );
}
