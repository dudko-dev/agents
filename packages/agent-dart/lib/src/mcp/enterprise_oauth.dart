// Enterprise-Managed Authorization for remote MCP servers (the browser core's
// `mcp/enterprise-oauth.ts`; the MCP extension `io.modelcontextprotocol/enterprise-managed-authorization`,
// also called Cross App Access): the organization's identity provider decides which MCP servers a
// user's client may reach, and no one is sent to a consent page.
//
// Two hops, both plain HTTP POSTs:
//
// 1. at the IdP - an RFC 8693 token exchange turns the user's ID token into an Identity Assertion
//    JWT Authorization Grant (ID-JAG) addressed to the MCP server's authorization server;
// 2. at the MCP authorization server - an RFC 7523 `jwt-bearer` grant turns the ID-JAG into an
//    ordinary access token.
//
// Only the resulting access token is stored. The ID token, the ID-JAG and the client assertions
// pass through memory and are never written, logged or put in an error. The client authenticates
// on each hop with a secret or with a signed assertion (`private_key_jwt`, RFC 7523 section 2.2);
// by default the audience of that assertion is the issuer identifier of the server it is for, as
// draft-ietf-oauth-rfc7523bis requires. The checks, messages and option rules are the browser
// core's, word for word; the TypeScript core leans on the MCP SDK's `auth()` for discovery and the
// second hop, and this port runs them itself (the same requests).
//
// A security boundary: every guard has a test (`test/mcp_enterprise_test.dart`, against the
// TypeScript cores' own test IdP and authorization server) and a mutation check.

part of 'oauth.dart';

/// The extension identifier a client declares in its capabilities.
const enterpriseManagedAuthorizationExtension =
    'io.modelcontextprotocol/enterprise-managed-authorization';

const _grantTokenExchange = 'urn:ietf:params:oauth:grant-type:token-exchange';
const _grantJwtBearer = 'urn:ietf:params:oauth:grant-type:jwt-bearer';
const _tokenTypeIdJag = 'urn:ietf:params:oauth:token-type:id-jag';
const _tokenTypeIdToken = 'urn:ietf:params:oauth:token-type:id_token';
const _clientAssertionType = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer';

/// Seconds a client assertion lives: long enough for one request, no more.
const _clientAssertionLifetimeSeconds = 60;

/// A failure of the enterprise flow, with the hop that refused: `discovery` (what the MCP server
/// published cannot be trusted or used), `idp` (the token exchange) or `authorization-server`
/// (the `jwt-bearer` grant). The message is short and safe to show: never a request body, a
/// token, an assertion, a secret or a key. What the authorization server said in full goes to
/// the log, redacted the same way.
class EnterpriseOAuthError implements Exception {
  EnterpriseOAuthError(this.hop, this.message, [this.code]);

  /// `discovery` | `idp` | `authorization-server`.
  final String hop;
  final String message;

  /// The OAuth `error` code the server answered with, when it sent one.
  final String? code;

  @override
  String toString() => message;
}

/// Signature algorithms for a `private_key_jwt` client assertion.
const enterpriseAssertionAlgorithms = [
  'ES256',
  'ES384',
  'ES512',
  'RS256',
  'RS384',
  'RS512',
  'PS256',
  'PS384',
  'PS512',
];

/// A key that signs a `private_key_jwt` client assertion WITHOUT handing its private part over -
/// the port's counterpart of the browser core's non-extractable `CryptoKey`: a WebCrypto key in
/// IndexedDB, a key read from the platform's secure storage at signing time, a hardware keystore.
/// [sign] answers the JWS signature (for ES*, the fixed-size `r || s`) of [input] under
/// [algorithm]; it throws for an algorithm it cannot sign with. Pass it as `privateKey`.
abstract interface class EnterpriseAssertionSigner {
  Future<List<int>> sign(String algorithm, List<int> input);
}

/// The enterprise identity provider (`EnterpriseIdpOptions`).
class EnterpriseIdpOptions {
  const EnterpriseIdpOptions({
    required this.tokenEndpoint,
    required this.clientId,
    this.issuer,
    this.clientSecret,
    this.clientAuthMethod,
    this.privateKey,
    this.keyId,
    this.algorithm,
    this.assertionAudience,
    this.assertionType,
  });

  /// The IdP's token endpoint, where the token exchange is posted. Configured, not discovered:
  /// it is where the user's ID token and the client's IdP credentials go.
  final String tokenEndpoint;

  /// The IdP's issuer identifier. Required with `private_key_jwt` (the audience of the client
  /// assertion) unless [assertionAudience] is `token-endpoint`.
  final String? issuer;

  /// This client's `client_id` at the IdP (the audience of the ID token).
  final String clientId;

  /// This client's secret at the IdP. Omit for a client the IdP treats as public.
  final String? clientSecret;

  /// `client_secret_basic` (the default with a secret), `client_secret_post` or `private_key_jwt`.
  final String? clientAuthMethod;

  /// The key for `private_key_jwt`: a private JWK (`Map`) - never stored, logged or put in an
  /// error - or an [EnterpriseAssertionSigner], whose private part this package never sees.
  final Object? privateKey;

  /// `kid` header of the assertion.
  final String? keyId;

  /// Signature algorithm of the assertion ([enterpriseAssertionAlgorithms]).
  final String? algorithm;

  /// `issuer` (default) or `token-endpoint`. Only with `private_key_jwt`.
  final String? assertionAudience;

  /// `client-authentication+jwt` (default) or `JWT`. Only with `private_key_jwt`.
  final String? assertionType;
}

/// What is said about a refusal that its error leaves out (redacted).
typedef EnterpriseOAuthLog = void Function(String level, String message);

/// Two issuer identifiers, equal as written or differing by one trailing slash.
bool _sameIssuer(String a, String b) => a == b || a == '$b/' || b == '$a/';

String _stripFragment(String url) => Uri.parse(url).removeFragment().toString();

/// RFC 9728 section 3.3: the resource a server publishes must be the URL we were configured with,
/// or a parent path of it on the same origin.
bool _resourceCovers(String resource, String serverUrl) {
  final published = Uri.tryParse(resource);
  if (published == null || !published.hasScheme) return false;
  final requested = Uri.parse(serverUrl);
  if (published.origin != requested.origin) return false;
  String slashed(String p) => p.endsWith('/') ? p : '$p/';
  return slashed(requested.path).startsWith(slashed(published.path));
}

/// The audience and the resource of the ID-JAG, read from what discovery found for THIS server
/// and from nothing else - and, once every check below has passed, the token endpoint that
/// metadata names. Throws (`hop: discovery`) when the published metadata cannot be trusted: the
/// authorization server and its token endpoint must be https or loopback; it must have published
/// metadata with an `issuer`, and that issuer must be the URL the metadata was fetched for (RFC
/// 8414 section 3.3); with [expectedIssuer], it must be that one; the published resource must
/// cover the configured server URL.
({String audience, String resource, String? tokenEndpoint}) enterpriseGrantTarget(
  String serverUrl,
  Map<String, Object?>? state, [
  String? expectedIssuer,
]) {
  Never refuse(String message) =>
      throw EnterpriseOAuthError('discovery', 'Enterprise MCP authorization: $message');
  if (state == null) {
    refuse('nothing is known about the authorization server of this MCP server yet');
  }
  final asUrl = '${state['authorizationServerUrl']}';
  final rawMeta = state['authorizationServerMetadata'];
  final metadata = rawMeta is Map ? rawMeta : null;
  final issuer = metadata?['issuer'];
  if (issuer is! String || issuer.isEmpty) {
    refuse(
      'the authorization server "$asUrl" published no metadata with an issuer, so there is no audience to ask the identity provider for',
    );
  }
  if (!_sameIssuer(issuer, asUrl)) {
    refuse(
      'the metadata fetched for "$asUrl" names another issuer ("$issuer"); refusing to request a grant for it',
    );
  }
  if (expectedIssuer != null && !_sameIssuer(issuer, expectedIssuer)) {
    refuse(
      'this MCP server points at the authorization server "$issuer", expected "$expectedIssuer"; refusing to send credentials there',
    );
  }
  final tokenEndpoint = metadata?['token_endpoint'];
  try {
    assertSecureOAuthUrl(asUrl, 'MCP authorization server');
    if (tokenEndpoint is String) {
      assertSecureOAuthUrl(tokenEndpoint, 'MCP authorization server token endpoint');
    }
  } on ArgumentError catch (e) {
    refuse('${e.message}');
  }
  final rawPrm = state['resourceMetadata'];
  final published = rawPrm is Map ? rawPrm['resource'] : null;
  if (published is String && !_resourceCovers(published, serverUrl)) {
    refuse('the protected resource "$published" this server published does not cover "$serverUrl"');
  }
  return (
    audience: issuer,
    resource: published is String ? published : _stripFragment(serverUrl),
    // Handed out only here, after the issuer and the scheme checks above.
    tokenEndpoint: tokenEndpoint is String && tokenEndpoint.isNotEmpty ? tokenEndpoint : null,
  );
}

/// Printable ASCII only, clipped: a server's words, safe to put in an error.
String? _printable(Object? value, [int max = 300]) {
  if (value is! String) return null;
  final clean = value.replaceAll(RegExp(r'[^\x20-\x7e]+'), ' ').trim();
  if (clean.isEmpty) return null;
  return clean.length > max ? '${clean.substring(0, max)}...' : clean;
}

/// `application/x-www-form-urlencoded` of one value, as URLSearchParams writes it.
String _formEncode(String value) => Uri.encodeQueryComponent(value);

/// Whatever a failure message is built from, the secrets of this exchange never leave in it - a
/// server that echoes the request, or a client that quotes it, included.
String _redact(String message, Iterable<String?> secrets) {
  var out = message;
  for (final secret in secrets) {
    if (secret == null || secret.isEmpty) continue;
    // As written, and as a form or a URL would spell it.
    for (final spelling in {secret, Uri.encodeComponent(secret), _formEncode(secret)}) {
      out = out.split(spelling).join('[redacted]');
    }
  }
  return out;
}

/// The strings of a key that must never be seen: a JWK's private members. A signer has none to
/// read.
List<String> _keySecrets(Object? key) => [
  if (key is Map)
    for (final m in const ['d', 'p', 'q', 'dp', 'dq', 'qi', 'k'])
      if (key[m] is String && (key[m] as String).isNotEmpty) key[m] as String,
];

String _b64(List<int> bytes) => base64Url.encode(bytes).replaceAll('=', '');

String _b64Json(Object? value) => _b64(utf8.encode(jsonEncode(value)));

String _uuid() {
  final r = math.Random.secure();
  final b = List.generate(16, (_) => r.nextInt(256));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  final h = b.map((x) => x.toRadixString(16).padLeft(2, '0')).join();
  return '${h.substring(0, 8)}-${h.substring(8, 12)}-${h.substring(12, 16)}-${h.substring(16, 20)}-${h.substring(20)}';
}

/// A `private_key_jwt` client assertion (RFC 7523 section 2.2, with the audience rule of
/// draft-ietf-oauth-rfc7523bis): `iss` = `sub` = the client, `aud` = the one audience the caller
/// chose, a random `jti`, `iat`, and an `exp` one minute away; header `typ`
/// `client-authentication+jwt` unless [type] says `JWT`. A failure to sign says so and nothing
/// more: the underlying error may describe the key.
String createClientAssertion({
  required String clientId,
  required String audience,
  required Map<String, Object?> privateKey,
  required String algorithm,
  String? keyId,
  String? type,
  DateTime Function()? now,
}) {
  final at = (now ?? DateTime.now)().millisecondsSinceEpoch ~/ 1000;
  final header = {
    'alg': algorithm,
    'typ': type == 'JWT' ? 'JWT' : 'client-authentication+jwt',
    'kid': ?(keyId != null && keyId.isNotEmpty ? keyId : null),
  };
  final payload = {
    'iss': clientId,
    'sub': clientId,
    'aud': audience,
    'jti': _uuid(),
    'iat': at,
    'exp': at + _clientAssertionLifetimeSeconds,
  };
  final input = '${_b64Json(header)}.${_b64Json(payload)}';
  List<int> signature;
  try {
    signature = jwsSign(algorithm, privateKey, utf8.encode(input));
  } catch (_) {
    throw StateError(
      'Enterprise MCP authorization: could not sign the client assertion with $algorithm; check that privateKey is a private key for that algorithm',
    );
  }
  return '$input.${_b64(signature)}';
}

/// [createClientAssertion] with either kind of key: a private JWK, or an
/// [EnterpriseAssertionSigner] asked for the signature (the same claims, header and failure).
Future<String> signClientAssertion({
  required String clientId,
  required String audience,
  required Object privateKey,
  required String algorithm,
  String? keyId,
  String? type,
  DateTime Function()? now,
}) async {
  if (privateKey is Map) {
    return createClientAssertion(
      clientId: clientId,
      audience: audience,
      privateKey: privateKey.cast<String, Object?>(),
      algorithm: algorithm,
      keyId: keyId,
      type: type,
      now: now,
    );
  }
  if (privateKey is! EnterpriseAssertionSigner) {
    throw StateError(
      'Enterprise MCP authorization: privateKey must be a private JWK or an EnterpriseAssertionSigner',
    );
  }
  final at = (now ?? DateTime.now)().millisecondsSinceEpoch ~/ 1000;
  final header = {
    'alg': algorithm,
    'typ': type == 'JWT' ? 'JWT' : 'client-authentication+jwt',
    'kid': ?(keyId != null && keyId.isNotEmpty ? keyId : null),
  };
  final payload = {
    'iss': clientId,
    'sub': clientId,
    'aud': audience,
    'jti': _uuid(),
    'iat': at,
    'exp': at + _clientAssertionLifetimeSeconds,
  };
  final input = '${_b64Json(header)}.${_b64Json(payload)}';
  List<int> signature;
  try {
    signature = await privateKey.sign(algorithm, utf8.encode(input));
  } catch (_) {
    throw StateError(
      'Enterprise MCP authorization: could not sign the client assertion with $algorithm; check that privateKey is a private key for that algorithm',
    );
  }
  return '$input.${_b64(signature)}';
}

/// One ID-JAG request (hop 1).
class IdJagRequest {
  const IdJagRequest({
    required this.idp,
    required this.idToken,
    required this.audience,
    required this.resource,
    this.scope,
    this.clientAssertion,
  });
  final EnterpriseIdpOptions idp;

  /// The ID token (the subject token).
  final String idToken;

  /// The issuer of the MCP server's authorization server.
  final String audience;

  /// The resource identifier of the MCP server.
  final String resource;
  final String? scope;

  /// The signed client assertion, when the IdP client uses `private_key_jwt`.
  final String? clientAssertion;
}

/// Hop 1: exchange the ID token for an ID-JAG at the IdP's token endpoint (RFC 8693, as profiled
/// by the ID-JAG draft, section 4.3). Returns the ID-JAG. Throws [EnterpriseOAuthError]
/// (`hop: idp`) unless the answer is a 200 whose `issued_token_type` is the ID-JAG type and whose
/// `access_token` is a non-empty string. A redirect is refused, not followed: the body holds the
/// ID token and the client's credential.
Future<String> requestIdJag(IdJagRequest req, {required http.Client client}) async {
  final idp = req.idp;
  final secrets = [
    req.idToken,
    idp.clientSecret,
    req.clientAssertion,
    ..._keySecrets(idp.privateKey),
  ];
  // Redacted BEFORE it is clipped: a clipped token no longer matches itself.
  String? said(Object? value, [int max = 300]) =>
      _printable(value is String ? _redact(value, secrets) : value, max);
  Never fail(String message, [String? code]) => throw EnterpriseOAuthError(
    'idp',
    _redact('Enterprise IdP token exchange failed: $message', secrets),
    code,
  );

  final params = <String, String>{
    'grant_type': _grantTokenExchange,
    'requested_token_type': _tokenTypeIdJag,
    'audience': req.audience,
    'resource': req.resource,
    'subject_token': req.idToken,
    'subject_token_type': _tokenTypeIdToken,
    if (req.scope != null && req.scope!.isNotEmpty) 'scope': req.scope!,
  };
  final headers = <String, String>{
    'content-type': 'application/x-www-form-urlencoded',
    'accept': 'application/json',
  };
  if (idp.clientAuthMethod == 'private_key_jwt') {
    if (req.clientAssertion == null) fail('no client assertion was made for the identity provider');
    params['client_assertion_type'] = _clientAssertionType;
    params['client_assertion'] = req.clientAssertion!;
  } else if (idp.clientSecret == null || idp.clientAuthMethod == 'client_secret_post') {
    params['client_id'] = idp.clientId;
    if (idp.clientSecret != null) params['client_secret'] = idp.clientSecret!;
  } else {
    // RFC 6749 section 2.3.1: both parts are form-encoded before the base64.
    headers['authorization'] =
        'Basic ${base64.encode(utf8.encode('${_formEncode(idp.clientId)}:${_formEncode(idp.clientSecret!)}'))}';
  }

  ({int status, String text}) answer;
  try {
    answer = await _postForm(client, Uri.parse(idp.tokenEndpoint), headers, params);
  } catch (e) {
    fail(
      'the request did not complete (${said(e is StateError ? e.message : '$e') ?? 'network error'})',
    );
  }
  if (answer.status >= 300 && answer.status < 400) {
    fail('the request did not complete (a redirect was refused)');
  }
  var body = <String, Object?>{};
  try {
    final parsed = jsonDecode(answer.text);
    if (parsed is Map) body = parsed.cast<String, Object?>();
  } catch (_) {
    // Not JSON: reported by status below.
  }
  if (answer.status < 200 || answer.status >= 300) {
    final code = said(body['error'], 80);
    final description = said(body['error_description']);
    fail(
      'the identity provider answered ${answer.status}${code != null ? ' $code' : ''}${description != null ? ' - $description' : ''}',
      code,
    );
  }
  if (body['issued_token_type'] != _tokenTypeIdJag) {
    fail(
      'the identity provider returned ${said(body['issued_token_type'], 120) ?? 'no issued_token_type'} where an ID-JAG ($_tokenTypeIdJag) was requested; nothing was sent to the MCP authorization server',
    );
  }
  final token = body['access_token'];
  if (token is! String || token.isEmpty) {
    fail(
      'the identity provider returned no ID-JAG; nothing was sent to the MCP authorization server',
    );
  }
  return token;
}

/// A form POST that never follows a redirect, its answer read up to the OAuth bound.
Future<({int status, String text})> _postForm(
  http.Client client,
  Uri url,
  Map<String, String> headers,
  Map<String, String> form,
) async {
  final signal = AbortSignal.timeout(30000);
  final req = http.AbortableRequest('POST', url, abortTrigger: signal.whenAborted)
    ..followRedirects = false
    ..headers.addAll(headers)
    ..body = form.entries.map((e) => '${_formEncode(e.key)}=${_formEncode(e.value)}').join('&');
  http.StreamedResponse res;
  try {
    res = await client.send(req);
  } on http.RequestAbortedException {
    throw StateError('timed out');
  } catch (e) {
    throw StateError(e is http.ClientException ? e.message : 'network error');
  }
  final bytes = <int>[];
  await for (final chunk in res.stream) {
    bytes.addAll(chunk);
    if (bytes.length > mcpOAuthMaxResponseBytes) {
      throw McpMessageTooLargeError(mcpOAuthMaxResponseBytes);
    }
  }
  return (status: res.statusCode, text: utf8.decode(bytes, allowMalformed: true));
}

bool _looksLikeUrl(String value) =>
    RegExp(r'^[a-z][a-z0-9+.-]*://', caseSensitive: false).hasMatch(value);

Never _configError(String message) => throw ArgumentError('Enterprise MCP authorization: $message');

const _assertionAudiences = ['issuer', 'token-endpoint'];
const _assertionTypes = ['client-authentication+jwt', 'JWT'];

/// The two options that shape a client assertion, for one hop ([prefix] is '' or 'idp.'): a value
/// that is not one of the known ones is refused rather than read as the default, and so is either
/// option where no assertion is signed.
void _checkAssertionShape(String prefix, String? method, String? audience, String? type) {
  if (audience != null && !_assertionAudiences.contains(audience)) {
    _configError("${prefix}assertionAudience must be 'issuer' or 'token-endpoint'");
  }
  if (type != null && !_assertionTypes.contains(type)) {
    _configError("${prefix}assertionType must be 'client-authentication+jwt' or 'JWT'");
  }
  if (method != 'private_key_jwt' && (audience != null || type != null)) {
    _configError(
      "${prefix}assertionAudience and ${prefix}assertionType are only used with ${prefix}clientAuthMethod 'private_key_jwt'",
    );
  }
}

/// A non-interactive OAuth provider: no redirect, no browser, no human. On first use, and
/// whenever the access token is missing, expired or rejected, it asks the IdP for a fresh ID-JAG
/// and trades it for an access token. Pass it as `McpHttpServerConfig.authProvider`.
class McpEnterpriseOAuthProvider implements McpAuthProvider {
  /// Every rule keeps a credential from going where nobody chose to send it: said when the
  /// provider is built, not in the middle of a flow.
  McpEnterpriseOAuthProvider({
    required this.serverUrl,
    required String clientId,
    required EnterpriseIdpOptions idp,
    required FutureOr<String> Function() getIdToken,
    String? clientSecret,
    String? clientAuthMethod,
    Object? privateKey,
    String? keyId,
    String? algorithm,
    String? assertionAudience,
    String? assertionType,
    String? expectedIssuer,
    String? scope,
    McpOAuthStorage? storage,
    int expirySkewSeconds = 30,
    EnterpriseOAuthLog? onLog,
    DateTime Function()? now,
  }) : _clientId = clientId,
       _idp = idp,
       _getIdToken = getIdToken,
       _clientSecret = clientSecret,
       _clientAuthMethod = clientAuthMethod,
       _privateKey = privateKey,
       _keyId = keyId,
       _algorithm = algorithm,
       _assertionAudience = assertionAudience,
       _assertionType = assertionType,
       _expectedIssuer = expectedIssuer,
       _scope = scope,
       storage = storage ?? MemoryOAuthStorage(),
       _ns = mcpEnterpriseOAuthNamespace(serverUrl),
       _skewMs = expirySkewSeconds * 1000,
       _onLog = onLog,
       _now = now ?? DateTime.now {
    _checkOptions();
  }

  @override
  final String serverUrl;

  /// The MCP extension this provider implements; the connector declares it.
  final String extension = enterpriseManagedAuthorizationExtension;

  final McpOAuthStorage storage;
  final String _clientId;
  final EnterpriseIdpOptions _idp;
  final FutureOr<String> Function() _getIdToken;
  final String? _clientSecret;
  final String? _clientAuthMethod;
  final Object? _privateKey;
  final String? _keyId;
  final String? _algorithm;
  final String? _assertionAudience;
  final String? _assertionType;
  final String? _expectedIssuer;
  final String? _scope;
  final String _ns;
  final int _skewMs;
  final EnterpriseOAuthLog? _onLog;
  final DateTime Function() _now;

  // Held (in memory only) between a granted ID-JAG and the access token it buys: nothing said
  // about a failure in that window may carry the grant or the client assertion.
  String? _pendingAssertion;
  String? _pendingClientAssertion;

  void _checkOptions() {
    assertSecureOAuthUrl(serverUrl);
    assertSecureOAuthUrl(_idp.tokenEndpoint, 'Enterprise IdP token endpoint');
    if (_expectedIssuer != null) assertSecureOAuthUrl(_expectedIssuer, 'MCP authorization server');
    if (_clientId.isEmpty || _idp.clientId.isEmpty) {
      _configError('clientId and idp.clientId are required');
    }
    // The client at the MCP authorization server.
    final method = _clientAuthMethod;
    if (method != null &&
        !const [
          'client_secret_basic',
          'client_secret_post',
          'private_key_jwt',
          'none',
        ].contains(method)) {
      _configError(
        "clientAuthMethod must be 'client_secret_basic', 'client_secret_post', 'private_key_jwt' or 'none'",
      );
    }
    if (_looksLikeUrl(_clientId)) {
      final url = Uri.tryParse(_clientId);
      if (url == null || url.scheme != 'https' || url.path.isEmpty || url.path == '/') {
        _configError(
          'a clientId that is a URL is a client ID metadata document: it requires https and a non-root path - refusing "$_clientId"',
        );
      }
      if (_clientSecret != null && _clientSecret.isNotEmpty) {
        _configError(
          'a client ID metadata document cannot be used with clientSecret: use private_key_jwt, or no credential',
        );
      }
    }
    final hasSecret = _clientSecret != null && _clientSecret.isNotEmpty;
    if (hasSecret && (method == 'private_key_jwt' || method == 'none')) {
      _configError("clientSecret is not used with clientAuthMethod '$method': remove one");
    }
    if ((method == 'client_secret_basic' || method == 'client_secret_post') && !hasSecret) {
      _configError("clientAuthMethod '$method' needs clientSecret");
    }
    if (hasSecret && _expectedIssuer == null) {
      _configError(
        'clientSecret needs expectedIssuer: without the issuer of the authorization server, the MCP server decides who receives the secret',
      );
    }
    if (_privateKey != null && _privateKey is! Map && _privateKey is! EnterpriseAssertionSigner) {
      _configError('privateKey must be a private JWK or an EnterpriseAssertionSigner');
    }
    if (method == 'private_key_jwt') {
      if (_privateKey == null || !enterpriseAssertionAlgorithms.contains(_algorithm)) {
        _configError(
          "clientAuthMethod 'private_key_jwt' needs privateKey and an algorithm (${enterpriseAssertionAlgorithms.join(', ')})",
        );
      }
      if (_expectedIssuer == null) {
        _configError(
          'private_key_jwt needs expectedIssuer: the audience of the client assertion must not come from the MCP server alone',
        );
      }
    } else if (_privateKey != null) {
      _configError("privateKey is only used with clientAuthMethod 'private_key_jwt'");
    }
    _checkAssertionShape('', method, _assertionAudience, _assertionType);

    // The client at the IdP.
    final idp = _idp;
    if (idp.clientAuthMethod != null &&
        !const [
          'client_secret_basic',
          'client_secret_post',
          'private_key_jwt',
        ].contains(idp.clientAuthMethod)) {
      _configError(
        "idp.clientAuthMethod must be 'client_secret_basic', 'client_secret_post' or 'private_key_jwt'",
      );
    }
    _checkAssertionShape('idp.', idp.clientAuthMethod, idp.assertionAudience, idp.assertionType);
    if (idp.privateKey != null &&
        idp.privateKey is! Map &&
        idp.privateKey is! EnterpriseAssertionSigner) {
      _configError('idp.privateKey must be a private JWK or an EnterpriseAssertionSigner');
    }
    if (idp.clientAuthMethod == 'private_key_jwt') {
      if (idp.privateKey == null || !enterpriseAssertionAlgorithms.contains(idp.algorithm)) {
        _configError(
          "idp.clientAuthMethod 'private_key_jwt' needs idp.privateKey and an idp.algorithm (${enterpriseAssertionAlgorithms.join(', ')})",
        );
      }
      // The audience is configuration either way: the issuer, or the token endpoint.
      if (idp.assertionAudience != 'token-endpoint' &&
          (idp.issuer == null || idp.issuer!.isEmpty)) {
        _configError(
          "idp.clientAuthMethod private_key_jwt needs idp.issuer: it is the audience of the client assertion (or set idp.assertionAudience to 'token-endpoint')",
        );
      }
      if (idp.clientSecret != null && idp.clientSecret!.isNotEmpty) {
        _configError("idp.clientSecret is not used with idp.clientAuthMethod 'private_key_jwt'");
      }
    } else if (idp.privateKey != null) {
      _configError("idp.privateKey is only used with idp.clientAuthMethod 'private_key_jwt'");
    }
    if (idp.issuer != null) assertSecureOAuthUrl(idp.issuer!, 'Enterprise IdP issuer');
  }

  String _key(String suffix) => '$_ns:$suffix';

  Future<Map<String, Object?>?> _readJson(String suffix) async {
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

  /// Everything of this provider that must not appear in an error or a log line.
  List<String?> _secrets() => [
    _pendingAssertion,
    _pendingClientAssertion,
    _clientSecret,
    _idp.clientSecret,
    ..._keySecrets(_privateKey),
    ..._keySecrets(_idp.privateKey),
  ];

  /// The detail an error leaves out, to the log: redacted first, then clipped.
  void _report(EnterpriseOAuthLog? log, String detail) {
    final sink = log ?? _onLog;
    final safe = _printable(_redact(detail, _secrets()), 600) ?? 'no detail';
    try {
      sink?.call('warn', '[mcp] enterprise authorization for $serverUrl: $safe');
    } catch (_) {
      // A log sink that throws does not get to change the outcome.
    }
  }

  void _clearPending() {
    _pendingAssertion = null;
    _pendingClientAssertion = null;
  }

  /// The pre-registered client, from configuration and never from storage.
  Map<String, Object?> clientInformation() => {
    'client_id': _clientId,
    if (_clientSecret != null && _clientSecret.isNotEmpty) 'client_secret': _clientSecret,
    'issuer': ?_expectedIssuer,
  };

  @override
  Future<Map<String, Object?>?> tokens() async {
    final stored = await _readJson('tokens');
    final t = stored?['tokens'];
    return t is Map ? t.cast<String, Object?>() : null;
  }

  Future<void> _saveTokens(Map<String, Object?> tokens) async {
    _clearPending();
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

  Future<Map<String, Object?>?> discoveryState() async {
    final state = await _readJson('discovery');
    if (state == null || state['authorizationServerUrl'] is! String) return null;
    return state;
  }

  @override
  Future<bool> isAccessTokenExpired() async {
    final stored = await _readJson('tokens');
    final t = stored?['tokens'];
    if (t is! Map || t['access_token'] is! String) return true;
    final at = stored!['expiresAt'];
    if (at is! num) return false;
    return _now().millisecondsSinceEpoch + _skewMs >= at;
  }

  Future<bool> isAuthorized() async => await tokens() != null;

  /// The SDK's `invalidateCredentials`: the client is configuration, so there is nothing of it to
  /// forget; tokens and discovery are dropped as asked.
  Future<void> invalidateCredentials(String scope) async {
    final targets = scope == 'all'
        ? const ['tokens', 'discovery']
        : scope == 'tokens' || scope == 'discovery'
        ? [scope]
        : const <String>[];
    for (final t in targets) {
      await storage.delete(_key(t));
    }
  }

  /// Forget what a provider for [serverUrl] kept in [storage] (the token, discovery) - without
  /// building one: a host removing a server.
  static Future<void> forget(String serverUrl, McpOAuthStorage storage) async {
    final ns = mcpEnterpriseOAuthNamespace(serverUrl);
    await storage.delete('$ns:tokens');
    await storage.delete('$ns:discovery');
  }

  /// Forget the access token and what discovery found for this server.
  Future<void> reset() => invalidateCredentials('all');

  /// Get an ID token from the host, exchange it at the IdP for an ID-JAG addressed to exactly the
  /// authorization server and resource discovery found for this server, and answer the
  /// `jwt-bearer` request. Throws before anything reaches the authorization server when discovery
  /// cannot be trusted or the IdP's answer is not an ID-JAG.
  Future<Map<String, String>> _prepareTokenRequest(http.Client client, String? scope) async {
    _clearPending();
    ({String audience, String resource, String? tokenEndpoint}) target;
    try {
      target = enterpriseGrantTarget(serverUrl, await discoveryState(), _expectedIssuer);
    } catch (_) {
      // Never keep a discovery result that was refused: the next attempt starts clean.
      await storage.delete(_key('discovery'));
      rethrow;
    }
    String idToken;
    try {
      idToken = await _getIdToken();
    } catch (_) {
      // The host's error is not repeated: it may quote the token it failed on.
      throw EnterpriseOAuthError(
        'idp',
        'Enterprise IdP token exchange failed: getIdToken() threw, so there is no ID token to exchange',
      );
    }
    if (idToken.isEmpty) {
      throw EnterpriseOAuthError(
        'idp',
        'Enterprise IdP token exchange failed: getIdToken() returned no ID token',
      );
    }
    final idp = _idp;
    // Signed for the IdP and for nothing else - its issuer or, when configured so, its token
    // endpoint, both from configuration.
    String? clientAssertion;
    if (idp.clientAuthMethod == 'private_key_jwt') {
      try {
        clientAssertion = await signClientAssertion(
          clientId: idp.clientId,
          audience: idp.assertionAudience == 'token-endpoint' ? idp.tokenEndpoint : idp.issuer!,
          privateKey: idp.privateKey!,
          algorithm: idp.algorithm!,
          keyId: idp.keyId,
          type: idp.assertionType,
          now: _now,
        );
      } on StateError catch (e) {
        throw EnterpriseOAuthError('idp', e.message);
      }
    }
    final assertion = await requestIdJag(
      IdJagRequest(
        idp: idp,
        idToken: idToken,
        audience: target.audience,
        resource: target.resource,
        scope: scope ?? _scope,
        clientAssertion: clientAssertion,
      ),
      client: client,
    );
    _pendingAssertion = assertion;
    return {'grant_type': _grantJwtBearer, 'assertion': assertion};
  }

  /// The client authentication of the grant: an assertion signed here for the issuer discovery
  /// found (and `expectedIssuer` confirmed), a secret, or `client_id` alone. Without an explicit
  /// `clientAuthMethod` the SDK's choice: a secret the way the server's metadata allows (Basic
  /// first), no secret means `client_id` alone.
  Future<void> _authenticateClient(
    Map<String, String> headers,
    Map<String, String> params,
    Map<String, Object?>? asMeta,
  ) async {
    var method = _clientAuthMethod;
    final hasSecret = _clientSecret != null && _clientSecret.isNotEmpty;
    if (method == null) {
      final supported = asMeta?['token_endpoint_auth_methods_supported'];
      final list = supported is List ? supported.whereType<String>().toList() : const <String>[];
      if (!hasSecret) {
        method = 'none';
      } else if (list.isEmpty || list.contains('client_secret_basic')) {
        method = 'client_secret_basic';
      } else if (list.contains('client_secret_post')) {
        method = 'client_secret_post';
      } else {
        method = 'none';
      }
    }
    if (method == 'private_key_jwt') {
      final target = enterpriseGrantTarget(serverUrl, await discoveryState(), _expectedIssuer);
      final audience = _assertionAudience == 'token-endpoint'
          ? target.tokenEndpoint
          : target.audience;
      if (audience == null) {
        _pendingAssertion = null;
        throw EnterpriseOAuthError(
          'discovery',
          "Enterprise MCP authorization: the authorization server \"${target.audience}\" published no token endpoint, so there is no audience for the client assertion (assertionAudience 'token-endpoint')",
        );
      }
      String assertion;
      try {
        assertion = await signClientAssertion(
          clientId: _clientId,
          audience: audience,
          privateKey: _privateKey!,
          algorithm: _algorithm!,
          keyId: _keyId,
          type: _assertionType,
          now: _now,
        );
      } on StateError catch (e) {
        _pendingAssertion = null;
        throw EnterpriseOAuthError('authorization-server', e.message);
      }
      _pendingClientAssertion = assertion;
      params['client_assertion_type'] = _clientAssertionType;
      params['client_assertion'] = assertion;
      return;
    }
    if (method == 'client_secret_basic') {
      headers['authorization'] =
          'Basic ${base64.encode(utf8.encode('${_formEncode(_clientId)}:${_formEncode(_clientSecret!)}'))}';
      return;
    }
    params['client_id'] = _clientId;
    if (method == 'client_secret_post') params['client_secret'] = _clientSecret!;
  }

  /// Run the whole flow now (discovery, IdP exchange, grant) and store the access token. The
  /// connector calls it before connecting when there is no usable token, and again when the
  /// server answers 401. A refusal is an [EnterpriseOAuthError] whose `hop` says who refused.
  Future<void> authorize({
    required http.Client client,
    EnterpriseOAuthLog? onLog,
    String? resourceMetadataUrl,
    String? scope,
  }) async {
    Map<String, Object?>? asMeta;
    Map<String, Object?>? discovery;
    try {
      discovery = await discoveryState();
      if (discovery == null || resourceMetadataUrl != null) {
        final prm = await _discoverResource(client, serverUrl, resourceMetadataUrl);
        final servers = prm?['authorization_servers'];
        final asUrl = servers is List && servers.isNotEmpty && servers.first is String
            ? servers.first as String
            : Uri.parse(serverUrl).origin;
        assertSecureOAuthUrl(asUrl, 'MCP OAuth');
        final meta = await _discoverAuthorizationServer(client, asUrl);
        discovery = {
          'authorizationServerUrl': asUrl,
          'resourceMetadata': ?prm,
          'authorizationServerMetadata': ?meta,
        };
        await storage.set(_key('discovery'), jsonEncode(discovery));
      }
    } catch (e) {
      if (e is EnterpriseOAuthError) rethrow;
      await storage.delete(_key('discovery')).catchError((_) {});
      final detail = e is ArgumentError ? '${e.message}' : (e is StateError ? e.message : '$e');
      throw EnterpriseOAuthError(
        'discovery',
        'Enterprise MCP authorization: discovery failed (${_printable(_redact(detail, _secrets()), 500) ?? 'no reason given'})',
        e is McpOAuthError ? e.error : null,
      );
    }
    final rawMeta = discovery['authorizationServerMetadata'];
    asMeta = rawMeta is Map ? rawMeta.cast<String, Object?>() : null;
    // Hop 1 (and every check of what discovery found).
    final params = await _prepareTokenRequest(client, scope);
    final target = enterpriseGrantTarget(serverUrl, discovery, _expectedIssuer);
    final headers = <String, String>{
      'content-type': 'application/x-www-form-urlencoded',
      'accept': 'application/json',
    };
    final tokenEndpoint =
        target.tokenEndpoint ??
        '${Uri.parse('${discovery['authorizationServerUrl']}').origin}/token';
    params['resource'] = target.resource;
    await _authenticateClient(headers, params, asMeta);
    // Hop 2: the grant. A refusal is final - every grant is already a fresh one.
    ({int status, String text}) answer;
    try {
      assertSecureOAuthUrl(tokenEndpoint, 'MCP authorization server token endpoint');
      answer = await _postForm(client, Uri.parse(tokenEndpoint), headers, params);
    } catch (e) {
      _report(onLog, 'the grant request did not complete: ${e is StateError ? e.message : e}');
      _clearPending();
      throw EnterpriseOAuthError(
        'authorization-server',
        'MCP authorization server could not be reached for the ID-JAG grant',
      );
    }
    var body = <String, Object?>{};
    try {
      final parsed = jsonDecode(answer.text);
      if (parsed is Map) body = parsed.cast<String, Object?>();
    } catch (_) {
      // Not JSON: the status is all there is.
    }
    if (answer.status < 200 || answer.status >= 300) {
      final code = _oauthCode(body['error']);
      final description = body['error_description'] is String
          ? body['error_description'] as String
          : answer.text;
      _report(
        onLog,
        'the authorization server refused the ID-JAG grant with ${answer.status}${code != null ? ' $code' : ''}${description.isNotEmpty ? ': $description' : ''}',
      );
      _clearPending();
      throw EnterpriseOAuthError(
        'authorization-server',
        'MCP authorization server refused the ID-JAG grant: ${code ?? 'no error code'} (HTTP ${answer.status})',
        code,
      );
    }
    final access = body['access_token'];
    if (access is! String || access.isEmpty || body['token_type'] is! String) {
      _report(onLog, 'the answer to the ID-JAG grant could not be used: not a token response');
      _clearPending();
      throw EnterpriseOAuthError(
        'authorization-server',
        'MCP authorization server answered the ID-JAG grant with something that is not a token response',
      );
    }
    await _saveTokens(body);
  }
}

/// The storage namespace of a server's enterprise token: its origin, path and query (as the
/// interactive provider's), under a prefix of its own - a token obtained for a user through the
/// IdP is never mistaken for one a person authorized by hand.
String mcpEnterpriseOAuthNamespace(String serverUrl) =>
    'mcp-enterprise-oauth:${mcpOAuthNamespace(serverUrl).substring('mcp-oauth:'.length)}';

/// An OAuth `error` code as RFC 6749 spells one, or nothing.
String? _oauthCode(Object? value) =>
    value is String && RegExp(r'^[A-Za-z0-9_.-]{1,64}$').hasMatch(value) ? value : null;

/// The transport's side of the enterprise provider: the token to send and, on a 401, a fresh
/// grant (no refresh token: the ID-JAG replaces it). A refusal by the IdP or the authorization
/// server fails the request with the error that names who refused.
class McpEnterpriseTransportAuth implements McpTransportAuth {
  McpEnterpriseTransportAuth(this.provider, this.client, [this.onLog]);
  final McpEnterpriseOAuthProvider provider;
  final http.Client client;
  final EnterpriseOAuthLog? onLog;

  @override
  Future<String?> accessToken() async => (await provider.tokens())?['access_token'] as String?;

  @override
  Future<bool> unauthorized(McpAuthChallenge? challenge, {String? refused}) async {
    await provider.invalidateCredentials('tokens');
    try {
      await provider.authorize(
        client: client,
        onLog: onLog,
        resourceMetadataUrl: challenge?.resourceMetadata,
        scope: challenge?.scope,
      );
    } on EnterpriseOAuthError catch (e) {
      if (e.hop == 'discovery') return false;
      rethrow;
    }
    return true;
  }
}
