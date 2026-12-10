// OAuth 2.1 for remote MCP servers (`mcp/oauth.ts` and the part of the MCP SDK's `auth()` it
// leans on): the protected resource's metadata (RFC 9728) and its authorization server's (RFC
// 8414, OpenID discovery as the fallback), the client registered by a client ID metadata
// document (CIMD) or dynamically (DCR, RFC 7591) - `registration: auto | cimd | dcr` -, the
// authorization-code flow with PKCE (S256), the `state` check, the `iss` check on the way back
// (RFC 9207), the resource indicator (RFC 8707), and refresh-token rotation.
//
// Where things are kept is the host's: an [McpOAuthStorage] (the Flutter package's is its vault).
// Every key is bound to the server's origin, path and query (`namespaceFor`), so a token of one
// server is never sent to another. Nothing navigates by itself: the authorization URL is handed
// to [McpOAuthProvider.onRedirect] / kept on [McpOAuthProvider.authorizationUrl], and the host
// opens it (a browser tab, a platform sign-in sheet) and calls [finishMcpOAuth] with what came
// back.

import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;

import 'package:crypto/crypto.dart' as crypto;
import 'package:http/http.dart' as http;

import '../abort.dart';
import 'jws.dart';
import 'transport.dart';

part 'enterprise_oauth.dart';

/// What `McpHttpServerConfig.authProvider` takes: the interactive [McpOAuthProvider] (a person
/// signs in) or the enterprise-managed [McpEnterpriseOAuthProvider] (no human step).
abstract interface class McpAuthProvider {
  /// The MCP endpoint this provider authorizes against.
  String get serverUrl;

  /// The stored tokens (`access_token`, ...), or null.
  Future<Map<String, Object?>?> tokens();

  /// True when there is no access token, or it expires within the skew window.
  Future<bool> isAccessTokenExpired();
}

/// Where an OAuth provider keeps its tokens, registration, PKCE verifier, state and discovery.
abstract class McpOAuthStorage {
  Future<String?> get(String key);
  Future<void> set(String key, String value);
  Future<void> delete(String key);
}

/// Non-persistent storage, for tests: everything dies with the object.
class MemoryOAuthStorage implements McpOAuthStorage {
  final map = <String, String>{};
  @override
  Future<String?> get(String key) async => map[key];
  @override
  Future<void> set(String key, String value) async => map[key] = value;
  @override
  Future<void> delete(String key) async => map.remove(key);
}

/// How the client is registered: `auto` (CIMD when the authorization server supports it and a
/// `clientMetadataUrl` is set, DCR otherwise), `cimd` only, or `dcr` only.
const mcpOAuthRegistrations = ['auto', 'cimd', 'dcr'];

const _loopbackHosts = {'localhost', '127.0.0.1', '[::1]', '::1'};

bool _isLoopback(Uri u) => _loopbackHosts.contains(u.host) || u.host == '::1';

/// OAuth over plaintext hands the bearer token to anyone on the path: only https, or a loopback
/// host. Parsed, not pattern-matched (`http://localhost.attacker.example/` is another host).
void assertSecureOAuthUrl(String url, [String label = 'MCP server']) {
  final parsed = Uri.tryParse(url);
  if (parsed == null || !parsed.hasScheme || parsed.host.isEmpty) {
    throw ArgumentError('$label: "$url" is not a valid URL');
  }
  if (parsed.scheme == 'https' || (parsed.scheme == 'http' && _isLoopback(parsed))) return;
  throw ArgumentError(
    '$label: MCP OAuth requires https (or a loopback host) - refusing to send tokens to "$url"',
  );
}

void _assertClientMetadataUrl(String url) {
  final parsed = Uri.tryParse(url);
  if (parsed != null && parsed.scheme == 'https' && parsed.path.isNotEmpty && parsed.path != '/') {
    return;
  }
  throw ArgumentError(
    'MCP OAuth: clientMetadataUrl requires https and a non-root path - refusing "$url"',
  );
}

String _resolveRegistration(String? registration, String? clientMetadataUrl) {
  if (registration == null) return 'auto';
  if (!mcpOAuthRegistrations.contains(registration)) {
    throw ArgumentError(
      "MCP OAuth: registration must be 'auto', 'cimd' or 'dcr' - refusing \"$registration\"",
    );
  }
  if (registration == 'cimd' && clientMetadataUrl == null) {
    throw ArgumentError(
      "MCP OAuth: registration 'cimd' needs a clientMetadataUrl - the client ID metadata document to sign in with",
    );
  }
  return registration;
}

/// The storage namespace of a server: its origin, path (no trailing slash) and query - two
/// servers on one host never share a registration or a token.
String mcpOAuthNamespace(String serverUrl) {
  final u = Uri.parse(serverUrl);
  var path = u.path;
  while (path.length > 1 && path.endsWith('/')) {
    path = path.substring(0, path.length - 1);
  }
  if (path == '/') path = '';
  return 'mcp-oauth:${u.origin}$path${u.hasQuery ? '?${u.query}' : ''}';
}

/// `application_type` read off the redirect: an https page is `web`, a loopback address or a
/// private-use scheme (an app's) is `native`.
String _applicationTypeFor(String redirectUrl) {
  final u = Uri.tryParse(redirectUrl);
  if (u == null) return 'native';
  return u.scheme == 'https' && !_isLoopback(u) ? 'web' : 'native';
}

const _kindKey = 'x-agent-registration';

String _randomToken([int bytes = 32]) {
  final r = math.Random.secure();
  return List.generate(bytes, (_) => r.nextInt(256).toRadixString(16).padLeft(2, '0')).join();
}

String _base64Url(List<int> bytes) => base64Url.encode(bytes).replaceAll('=', '');

/// RFC 9207: is the `iss` of an authorization response the authorization server this flow was
/// started with? Throws when it is not; the code is then never exchanged.
void checkAuthorizationResponseIssuer(
  String? iss,
  Map<String, Object?>? discoveryState, [
  String? clientIssuer,
]) {
  final metadata = discoveryState?['authorizationServerMetadata'];
  final meta = metadata is Map ? metadata : null;
  final expected = discoveryState != null
      ? (meta?['issuer'] is String
            ? meta!['issuer'] as String
            : '${discoveryState['authorizationServerUrl']}')
      : clientIssuer;
  if (iss == null) {
    if (meta?['authorization_response_iss_parameter_supported'] == true) {
      throw StateError(
        'Authorization response carried no "iss", which this authorization server says it always sends; refusing to exchange the code (possible mix-up attack)',
      );
    }
    return;
  }
  if (expected != null && iss != expected) {
    throw StateError(
      'Authorization response came from issuer "$iss", expected "$expected"; refusing to exchange the code (possible mix-up attack)',
    );
  }
}

/// The OAuth client of one MCP server: what it keeps and how the person is sent to sign in.
class McpOAuthProvider implements McpAuthProvider {
  McpOAuthProvider({
    required this.serverUrl,
    required String redirectUrl,
    McpOAuthStorage? storage,
    String clientName = 'agent-dart',
    String? scope,
    Map<String, Object?>? clientMetadata,
    String? clientMetadataUrl,
    String? registration,
    int expirySkewSeconds = 30,
    this.onRedirect,
    DateTime Function()? now,
  }) : storage = storage ?? MemoryOAuthStorage(),
       _redirectUrl = redirectUrl,
       _ns = mcpOAuthNamespace(serverUrl),
       _skewMs = expirySkewSeconds * 1000,
       _now = now ?? DateTime.now {
    assertSecureOAuthUrl(serverUrl);
    if (clientMetadataUrl != null) _assertClientMetadataUrl(clientMetadataUrl);
    _clientMetadataUrl = clientMetadataUrl;
    this.registration = _resolveRegistration(registration, clientMetadataUrl);
    this.clientMetadata = {
      'client_name': clientName,
      'redirect_uris': [redirectUrl],
      'grant_types': ['authorization_code', 'refresh_token'],
      'response_types': ['code'],
      // A public client: an app cannot hold a client_secret. PKCE protects the exchange.
      'token_endpoint_auth_method': 'none',
      'application_type': _applicationTypeFor(redirectUrl),
      'scope': ?scope,
      ...?clientMetadata,
    };
  }

  /// The MCP endpoint this provider authorizes against.
  @override
  final String serverUrl;
  final McpOAuthStorage storage;
  final String _redirectUrl;
  final String _ns;
  final int _skewMs;
  final DateTime Function() _now;
  String? _clientMetadataUrl;
  late final String registration;
  late final Map<String, Object?> clientMetadata;

  /// Called when the person must visit the authorization server.
  final FutureOr<void> Function(Uri url)? onRedirect;

  /// Set when an authorization redirect was asked for; the host opens it.
  Uri? authorizationUrl;

  Future<void>? _settled;

  String get redirectUrl => _redirectUrl;

  /// The port of a LOOPBACK redirect for the flow under way (RFC 8252 section 7.3: a native app
  /// listens on `http://127.0.0.1:<any port>/...` for the answer, and the authorization server
  /// allows any port there). [redirectUrl] - what is registered (DCR, the client document) - stays
  /// without it; the authorization request and the code exchange carry [redirectUri]. Only for an
  /// http loopback [redirectUrl].
  int? redirectPort;

  /// The `redirect_uri` of the authorization request and of the code exchange: [redirectUrl], with
  /// [redirectPort] when one is set.
  String get redirectUri {
    final port = redirectPort;
    if (port == null) return _redirectUrl;
    final u = Uri.parse(_redirectUrl);
    if (u.scheme != 'http' || !_isLoopback(u) || port < 1 || port > 65535) {
      throw StateError('redirectPort is for an http loopback redirectUrl only');
    }
    return u.replace(port: port).toString();
  }

  /// The client ID metadata document (CIMD) - never with `registration: 'dcr'`.
  String? get clientMetadataUrl => registration == 'dcr' ? null : _clientMetadataUrl;

  String _key(String suffix) => '$_ns:$suffix';

  Future<Map<String, Object?>?> _readJson(String suffix) async {
    // A value that cannot be read (a store cleared under it, a broken record) is no value: the
    // flow authorizes again instead of failing forever.
    try {
      final raw = await storage.get(_key(suffix));
      if (raw == null) return null;
      final v = jsonDecode(raw);
      return v is Map ? v.cast<String, Object?>() : null;
    } catch (_) {
      await storage.delete(_key(suffix)).catchError((_) {});
      return null;
    }
  }

  /// A new `state`, kept for the way back.
  Future<String> state() async {
    final value = _randomToken();
    await storage.set(_key('state'), value);
    return value;
  }

  /// The `state` check of the way back. Single-use: dropped whether or not it matched.
  Future<bool> verifyState(String? returned) async {
    final expected = await storage.get(_key('state'));
    await storage.delete(_key('state'));
    return expected != null && returned != null && expected == returned;
  }

  String _kindOf(Object? clientId) =>
      _clientMetadataUrl != null && clientId == _clientMetadataUrl ? 'cimd' : 'dcr';

  Future<({Map<String, Object?> info, String kind})?> _readClient() async {
    final stored = await _readJson('client');
    if (stored == null) return null;
    final info = Map<String, Object?>.of(stored);
    final stamp = info.remove(_kindKey);
    final kind = stamp == 'cimd' || stamp == 'dcr' ? stamp as String : _kindOf(info['client_id']);
    return (info: info, kind: kind);
  }

  bool _fits(({Map<String, Object?> info, String kind}) client) {
    if (registration == 'cimd') {
      return client.kind == 'cimd' && client.info['client_id'] == _clientMetadataUrl;
    }
    if (registration == 'dcr') return client.kind == 'dcr';
    return true;
  }

  Future<void> _forgetClient() async {
    await storage.delete(_key('client'));
    await storage.delete(_key('tokens'));
  }

  /// Under `cimd` / `dcr`: a stored client of the other kind is forgotten with its tokens, once.
  Future<void> _settle() {
    if (registration == 'auto') return Future.value();
    return _settled ??=
        () async {
          final client = await _readClient();
          if (client != null && !_fits(client)) await _forgetClient();
        }().catchError((Object e) {
          _settled = null;
          throw e;
        });
  }

  Future<void> _assertCimdSupported() async {
    final discovery = await discoveryState();
    final metadata = discovery?['authorizationServerMetadata'];
    final meta = metadata is Map ? metadata : null;
    if (meta?['client_id_metadata_document_supported'] == true) return;
    await storage.delete(_key('discovery')).catchError((_) {});
    final server = meta?['issuer'] is String
        ? meta!['issuer']
        : discovery?['authorizationServerUrl'];
    throw StateError(
      server != null
          ? "MCP OAuth: the authorization server $server of $serverUrl does not support client ID metadata documents (CIMD), which this connection requires (registration: 'cimd') - nothing was sent to its registration endpoint"
          : "MCP OAuth: no record of the authorization server of $serverUrl, so its support for client ID metadata documents (CIMD), which this connection requires (registration: 'cimd'), cannot be confirmed - nothing was registered",
    );
  }

  /// The client to sign in as, or null to register one.
  Future<Map<String, Object?>?> clientInformation() async {
    await _settle();
    final client = await _readClient();
    if (client != null && _fits(client)) return client.info;
    if (client != null) await _forgetClient();
    if (registration == 'cimd') await _assertCimdSupported();
    return null;
  }

  Future<void> saveClientInformation(Map<String, Object?> info) async {
    final record = {...info, _kindKey: _kindOf(info['client_id'])};
    await storage.set(_key('client'), jsonEncode(record));
  }

  /// How the stored client was registered: `cimd`, `dcr`, or null.
  Future<String?> registrationKind() async {
    await _settle();
    final client = await _readClient();
    return client != null && _fits(client) ? client.kind : null;
  }

  @override
  Future<Map<String, Object?>?> tokens() async {
    await _settle();
    final t = (await _readJson('tokens'))?['tokens'];
    return t is Map ? t.cast<String, Object?>() : null;
  }

  Future<void> saveTokens(Map<String, Object?> tokens) async {
    final expiresIn = tokens['expires_in'];
    await storage.set(
      _key('tokens'),
      jsonEncode({
        'tokens': tokens,
        if (expiresIn is num)
          'expiresAt': _now().millisecondsSinceEpoch + (expiresIn * 1000).round(),
      }),
    );
  }

  Future<void> saveCodeVerifier(String verifier) => storage.set(_key('verifier'), verifier);

  Future<String> codeVerifier() async {
    final v = await storage.get(_key('verifier'));
    if (v == null || v.isEmpty) {
      throw StateError(
        'No PKCE code verifier stored: the authorization was started on another device or profile, or storage was cleared mid-flow',
      );
    }
    return v;
  }

  Future<void> saveDiscoveryState(Map<String, Object?> state) =>
      storage.set(_key('discovery'), jsonEncode(state));

  Future<Map<String, Object?>?> discoveryState() async {
    final s = await _readJson('discovery');
    if (s == null || s['authorizationServerUrl'] is! String) return null;
    return s;
  }

  Future<void> redirectToAuthorization(Uri url) async {
    authorizationUrl = url;
    await onRedirect?.call(url);
  }

  /// Forget what the server rejected: `tokens`, `client`, `verifier`, `discovery`, or `all`.
  Future<void> invalidateCredentials(String scope) async {
    final targets = scope == 'all'
        ? ['tokens', 'client', 'verifier', 'state', 'discovery']
        : [scope];
    for (final t in targets) {
      await storage.delete(_key(t));
    }
  }

  /// True when there is no access token, or it expires within the skew window.
  @override
  Future<bool> isAccessTokenExpired() async {
    await _settle();
    final stored = await _readJson('tokens');
    final t = stored?['tokens'];
    if (t is! Map || t['access_token'] is! String) return true;
    final at = stored!['expiresAt'];
    if (at is! num) return false;
    return _now().millisecondsSinceEpoch + _skewMs >= at;
  }

  Future<bool> isAuthorized() async => await tokens() != null;

  /// Forget tokens, registration, verifier, state and discovery for this server.
  Future<void> reset() async {
    authorizationUrl = null;
    await invalidateCredentials('all');
  }
}

/// What an authorization callback carried.
class McpOAuthCallback {
  const McpOAuthCallback({this.code, this.state, this.iss, this.error, this.errorDescription});
  final String? code;
  final String? state;
  final String? iss;
  final String? error;
  final String? errorDescription;
}

/// The authorization-code parameters of a redirect URL (its query and, for a hash-routed page,
/// what follows `?` in its fragment), or null when it carries neither a code nor an error.
McpOAuthCallback? readOAuthCallback(String href) {
  final url = Uri.tryParse(href);
  if (url == null) return null;
  final params = Map<String, String>.of(url.queryParameters);
  final q = url.fragment.indexOf('?');
  if (q >= 0) {
    try {
      for (final e in Uri.splitQueryString(url.fragment.substring(q + 1)).entries) {
        params.putIfAbsent(e.key, () => e.value);
      }
    } catch (_) {}
  }
  final code = params['code'];
  final error = params['error'];
  if ((code == null || code.isEmpty) && (error == null || error.isEmpty)) return null;
  return McpOAuthCallback(
    code: code,
    state: params['state'],
    iss: params['iss'],
    error: error,
    errorDescription: params['error_description'],
  );
}

/// The most one OAuth document or token answer may take, in bytes.
const mcpOAuthMaxResponseBytes = 1024 * 1024;

/// An OAuth endpoint answered with an error (`{ error, error_description }`).
class McpOAuthError implements Exception {
  McpOAuthError(this.error, [this.description, this.status]);
  final String error;
  final String? description;
  final int? status;
  @override
  String toString() =>
      'OAuth error "$error"${description != null ? ': $description' : ''}${status != null ? ' (HTTP $status)' : ''}';
}

Future<({int status, Map<String, Object?>? json})> _fetchJson(
  http.Client client,
  Uri url, {
  String method = 'GET',
  Map<String, String> headers = const {},
  Object? body,
  int timeoutMs = 30000,
}) async {
  // Every endpoint an OAuth flow talks to carries a code, a verifier or a token: https only.
  assertSecureOAuthUrl('$url', 'MCP OAuth');
  final signal = AbortSignal.timeout(timeoutMs);
  final req = http.AbortableRequest(method, url, abortTrigger: signal.whenAborted)
    ..followRedirects = false
    ..headers.addAll({'accept': 'application/json', ...headers});
  if (body is String) req.body = body;
  if (body is Map<String, String>) req.bodyFields = body;
  http.StreamedResponse res;
  try {
    res = await client.send(req);
  } on http.RequestAbortedException {
    throw signal.reason ?? TimeoutError();
  }
  final bytes = <int>[];
  await for (final chunk in res.stream) {
    bytes.addAll(chunk);
    if (bytes.length > mcpOAuthMaxResponseBytes) {
      throw McpMessageTooLargeError(mcpOAuthMaxResponseBytes);
    }
  }
  Map<String, Object?>? json;
  try {
    final v = jsonDecode(utf8.decode(bytes, allowMalformed: true));
    if (v is Map) json = v.cast<String, Object?>();
  } catch (_) {}
  return (status: res.statusCode, json: json);
}

/// The well-known URLs for [suffix] of [base], path-aware first (RFC 8414 / RFC 9728).
List<Uri> _wellKnown(Uri base, String suffix) {
  var path = base.path;
  if (path.endsWith('/')) path = path.substring(0, path.length - 1);
  return [
    if (path.isNotEmpty)
      base.replace(path: '/.well-known/$suffix$path', query: null, fragment: null),
    base.replace(path: '/.well-known/$suffix', query: null, fragment: null),
  ];
}

Future<Map<String, Object?>?> _discoverResource(
  http.Client client,
  String serverUrl,
  String? resourceMetadataUrl,
) async {
  final candidates = resourceMetadataUrl != null
      ? [Uri.parse(resourceMetadataUrl)]
      : _wellKnown(Uri.parse(serverUrl), 'oauth-protected-resource');
  for (final u in candidates) {
    final r = await _fetchJson(client, u, headers: {'mcp-protocol-version': '2025-11-25'});
    if (r.status == 200 && r.json != null) return r.json;
    if (r.status >= 500) throw McpOAuthError('server_error', 'resource metadata', r.status);
  }
  return null;
}

Future<Map<String, Object?>?> _discoverAuthorizationServer(
  http.Client client,
  String issuer,
) async {
  final base = Uri.parse(issuer);
  var path = base.path;
  if (path.endsWith('/')) path = path.substring(0, path.length - 1);
  final candidates = [
    ..._wellKnown(base, 'oauth-authorization-server'),
    if (path.isNotEmpty) base.replace(path: '/.well-known/openid-configuration$path'),
    if (path.isNotEmpty) base.replace(path: '$path/.well-known/openid-configuration'),
    if (path.isEmpty) base.replace(path: '/.well-known/openid-configuration'),
  ];
  for (final u in candidates) {
    final r = await _fetchJson(client, u);
    if (r.status == 200 && r.json != null) return r.json;
  }
  return null;
}

/// The resource a token is asked for (RFC 8707): the protected resource's own `resource`, which
/// must be the server's URL or a parent of it on the same origin.
String? _resourceOf(String serverUrl, Map<String, Object?>? resourceMetadata) {
  final declared = resourceMetadata?['resource'];
  if (declared is! String) return null;
  final server = Uri.parse(serverUrl);
  final r = Uri.tryParse(declared);
  if (r == null || r.origin != server.origin || !server.path.startsWith(r.path)) {
    throw StateError(
      'Protected resource $declared does not match the MCP server $serverUrl; refusing to authorize',
    );
  }
  return declared;
}

/// The SDK's `auth()`: discovery, the client, then the code exchange, a refresh, or a new
/// authorization. Answers `AUTHORIZED` or `REDIRECT` (the person must visit
/// [McpOAuthProvider.authorizationUrl]). With [refreshOnly] it never starts an authorization:
/// a refresh that cannot be made answers `REDIRECT` without a URL.
Future<String> mcpAuth(
  McpOAuthProvider provider, {
  required http.Client client,
  String? authorizationCode,
  String? resourceMetadataUrl,
  String? scope,
  bool refreshOnly = false,
}) async {
  final serverUrl = provider.serverUrl;
  // Discovery: what was found before is reused (and must be, for a code).
  var discovery = await provider.discoveryState();
  if (discovery == null || resourceMetadataUrl != null && authorizationCode == null) {
    if (authorizationCode != null) {
      throw StateError(
        'Authorization cannot be completed: the record of which authorization server it was started with is not in the store; start the authorization again',
      );
    }
    final prm = await _discoverResource(client, serverUrl, resourceMetadataUrl);
    final servers = prm?['authorization_servers'];
    final asUrl = servers is List && servers.isNotEmpty && servers.first is String
        ? servers.first as String
        : Uri.parse(serverUrl).origin;
    assertSecureOAuthUrl(asUrl, 'MCP OAuth');
    final asMeta = await _discoverAuthorizationServer(client, asUrl);
    discovery = {
      'authorizationServerUrl': asUrl,
      'resourceMetadata': ?prm,
      'authorizationServerMetadata': ?asMeta,
    };
    await provider.saveDiscoveryState(discovery);
  }
  final asUrl = discovery['authorizationServerUrl'] as String;
  final asMeta = discovery['authorizationServerMetadata'] is Map
      ? (discovery['authorizationServerMetadata'] as Map).cast<String, Object?>()
      : null;
  final prm = discovery['resourceMetadata'] is Map
      ? (discovery['resourceMetadata'] as Map).cast<String, Object?>()
      : null;
  final resource = _resourceOf(serverUrl, prm);
  String endpoint(String key, String fallback) =>
      asMeta?[key] is String ? asMeta![key] as String : '${Uri.parse(asUrl).origin}$fallback';
  final tokenEndpoint = Uri.parse(endpoint('token_endpoint', '/token'));

  // The client.
  var info = await provider.clientInformation();
  if (info == null) {
    if (authorizationCode != null) {
      throw StateError(
        'Existing OAuth client information is required when exchanging an authorization code',
      );
    }
    if (refreshOnly) return 'REDIRECT';
    final cimd = provider.clientMetadataUrl;
    if (cimd != null && asMeta?['client_id_metadata_document_supported'] == true) {
      info = {'client_id': cimd};
      await provider.saveClientInformation(info);
    } else {
      final reg = asMeta?['registration_endpoint'];
      if (reg is! String) {
        throw StateError(
          'The authorization server of $serverUrl does not support dynamic client registration',
        );
      }
      final r = await _fetchJson(
        client,
        Uri.parse(reg),
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: jsonEncode(provider.clientMetadata),
      );
      if (r.status < 200 || r.status >= 300 || r.json?['client_id'] is! String) {
        throw McpOAuthError(
          '${r.json?['error'] ?? 'registration_failed'}',
          r.json?['error_description'] as String?,
          r.status,
        );
      }
      info = r.json!;
      await provider.saveClientInformation(info);
    }
  }
  final clientId = '${info['client_id']}';

  Future<void> token(Map<String, String> form) async {
    final r = await _fetchJson(
      client,
      tokenEndpoint,
      method: 'POST',
      headers: {'content-type': 'application/x-www-form-urlencoded'},
      body: {...form, 'client_id': clientId, 'resource': ?resource},
    );
    if (r.status != 200 || r.json?['access_token'] is! String) {
      throw McpOAuthError(
        '${r.json?['error'] ?? 'invalid_response'}',
        r.json?['error_description'] is String ? r.json!['error_description'] as String : null,
        r.status,
      );
    }
    final previous = await provider.tokens();
    await provider.saveTokens({
      ...r.json!,
      // A server that does not rotate keeps the refresh token it gave.
      if (r.json!['refresh_token'] == null && previous?['refresh_token'] is String)
        'refresh_token': previous!['refresh_token'],
    });
  }

  if (authorizationCode != null) {
    await token({
      'grant_type': 'authorization_code',
      'code': authorizationCode,
      'code_verifier': await provider.codeVerifier(),
      'redirect_uri': provider.redirectUri,
    });
    return 'AUTHORIZED';
  }

  final held = await provider.tokens();
  final refresh = held?['refresh_token'];
  if (refresh is String && refresh.isNotEmpty) {
    try {
      await token({'grant_type': 'refresh_token', 'refresh_token': refresh});
      return 'AUTHORIZED';
    } on McpOAuthError catch (e) {
      if (e.error == 'invalid_client' || e.error == 'unauthorized_client') {
        await provider.invalidateCredentials('client');
        await provider.invalidateCredentials('tokens');
      } else if (e.error == 'invalid_grant') {
        await provider.invalidateCredentials('tokens');
      }
      if (refreshOnly) return 'REDIRECT';
    } catch (_) {
      if (refreshOnly) return 'REDIRECT';
    }
  }
  if (refreshOnly) return 'REDIRECT';

  // A new authorization: PKCE, state, and the URL the person visits.
  final verifier = _base64Url(List.generate(32, (_) => math.Random.secure().nextInt(256)));
  final challenge = _base64Url(crypto.sha256.convert(ascii.encode(verifier)).bytes);
  await provider.saveCodeVerifier(verifier);
  final state = await provider.state();
  final scopes = prm?['scopes_supported'];
  final wanted =
      scope ??
      (scopes is List && scopes.isNotEmpty ? scopes.join(' ') : null) ??
      provider.clientMetadata['scope'] as String?;
  final authorize = Uri.parse(endpoint('authorization_endpoint', '/authorize'));
  assertSecureOAuthUrl('$authorize', 'MCP OAuth');
  final url = authorize.replace(
    queryParameters: {
      ...authorize.queryParameters,
      'response_type': 'code',
      'client_id': clientId,
      'code_challenge': challenge,
      'code_challenge_method': 'S256',
      'redirect_uri': provider.redirectUri,
      'state': state,
      'scope': ?wanted,
      'resource': ?resource,
    },
  );
  await provider.redirectToAuthorization(url);
  return 'REDIRECT';
}

/// Begin (or silently renew) an authorization: `AUTHORIZED` when a usable token is in hand, or
/// `REDIRECT` when the person must visit [McpOAuthProvider.authorizationUrl].
Future<String> beginMcpOAuth(McpOAuthProvider provider, {http.Client? client}) async {
  provider.authorizationUrl = null;
  final c = client ?? http.Client();
  try {
    return await mcpAuth(provider, client: c);
  } finally {
    if (client == null) c.close();
  }
}

/// Finish the flow after the authorization server sent the person back: the `state`, then the
/// issuer (RFC 9207), then the code exchange (PKCE). Throws on an error, a state mismatch, an
/// issuer that is not the one the flow started with, or a failed exchange.
Future<void> finishMcpOAuth(
  McpOAuthProvider provider,
  McpOAuthCallback callback, {
  http.Client? client,
}) async {
  if (callback.error != null) {
    throw StateError(
      'Authorization denied by the server: ${callback.error}${callback.errorDescription != null ? ' - ${callback.errorDescription}' : ''}',
    );
  }
  if (callback.code == null || callback.code!.isEmpty) {
    throw StateError('Authorization callback carried no code');
  }
  if (!await provider.verifyState(callback.state)) {
    throw StateError('Authorization state mismatch; refusing to exchange the code (possible CSRF)');
  }
  final discovery = await provider.discoveryState();
  checkAuthorizationResponseIssuer(
    callback.iss,
    discovery,
    (await provider.clientInformation())?['issuer'] as String?,
  );
  if (discovery == null) {
    throw StateError(
      'Authorization cannot be completed: the record of which authorization server it was started with is not in the store (started by an older version, or cleared in between); start the authorization again',
    );
  }
  final c = client ?? http.Client();
  try {
    final result = await mcpAuth(provider, client: c, authorizationCode: callback.code);
    if (result != 'AUTHORIZED') {
      throw StateError('Token exchange did not complete ($result)');
    }
  } finally {
    if (client == null) c.close();
  }
}

/// The transport's side of a provider: the token to send, a refresh on a 401, and - when no
/// refresh helps - the authorization URL recorded for the host (never opened from inside a
/// call: the connect or the call fails with [McpUnauthorizedError]).
class McpOAuthTransportAuth implements McpTransportAuth {
  McpOAuthTransportAuth(this.provider, this.client);
  final McpOAuthProvider provider;
  final http.Client client;

  @override
  Future<String?> accessToken() async => (await provider.tokens())?['access_token'] as String?;

  @override
  Future<bool> unauthorized(McpAuthChallenge? challenge) async {
    final result = await mcpAuth(
      provider,
      client: client,
      resourceMetadataUrl: challenge?.resourceMetadata,
      scope: challenge?.scope,
    );
    return result == 'AUTHORIZED';
  }
}
