// The store screenshots' network: every request of the app to a provider's API goes to the
// scripted endpoint on 127.0.0.1 (`store_scripted.dart`) instead - Google AI and OpenAI, the two
// providers the scenes connect -, and nothing else leaves the device: any other host is refused.
// The app's own code runs unchanged; only `HttpClient` (what `package:http` uses off the web) is
// wrapped, through `HttpOverrides`.

import 'dart:io';

/// The provider hosts the scripted endpoint answers for, and the path prefix each gets there.
const scriptedHosts = {'generativelanguage.googleapis.com': 'google', 'api.openai.com': 'openai'};

/// Routes the providers' hosts to `http://127.0.0.1:[port]/<prefix>/...` and refuses every other
/// host but loopback (the capture server of the workflow is on loopback).
class LoopbackOverrides extends HttpOverrides {
  LoopbackOverrides(this.port);
  final int port;
  @override
  HttpClient createHttpClient(SecurityContext? context) =>
      _LoopbackClient(super.createHttpClient(context), port);
}

bool _loopback(String host) => host == '127.0.0.1' || host == 'localhost' || host == '::1';

class _LoopbackClient implements HttpClient {
  _LoopbackClient(this._inner, this._port);
  final HttpClient _inner;
  final int _port;

  Uri _route(Uri url) {
    final prefix = scriptedHosts[url.host];
    if (prefix != null) {
      return url.replace(
        scheme: 'http',
        host: '127.0.0.1',
        port: _port,
        path: '/$prefix${url.path}',
      );
    }
    if (_loopback(url.host)) return url;
    throw SocketException('The store screenshots reach no host but loopback: ${url.host}');
  }

  @override
  Future<HttpClientRequest> openUrl(String method, Uri url) => _inner.openUrl(method, _route(url));
  @override
  Future<HttpClientRequest> open(String method, String host, int port, String path) =>
      openUrl(method, Uri(scheme: 'http', host: host, port: port, path: path));
  @override
  Future<HttpClientRequest> getUrl(Uri url) => openUrl('GET', url);
  @override
  Future<HttpClientRequest> get(String host, int port, String path) =>
      open('GET', host, port, path);
  @override
  Future<HttpClientRequest> postUrl(Uri url) => openUrl('POST', url);
  @override
  Future<HttpClientRequest> post(String host, int port, String path) =>
      open('POST', host, port, path);
  @override
  Future<HttpClientRequest> putUrl(Uri url) => openUrl('PUT', url);
  @override
  Future<HttpClientRequest> put(String host, int port, String path) =>
      open('PUT', host, port, path);
  @override
  Future<HttpClientRequest> deleteUrl(Uri url) => openUrl('DELETE', url);
  @override
  Future<HttpClientRequest> delete(String host, int port, String path) =>
      open('DELETE', host, port, path);
  @override
  Future<HttpClientRequest> headUrl(Uri url) => openUrl('HEAD', url);
  @override
  Future<HttpClientRequest> head(String host, int port, String path) =>
      open('HEAD', host, port, path);
  @override
  Future<HttpClientRequest> patchUrl(Uri url) => openUrl('PATCH', url);
  @override
  Future<HttpClientRequest> patch(String host, int port, String path) =>
      open('PATCH', host, port, path);

  @override
  void close({bool force = false}) => _inner.close(force: force);

  @override
  bool get autoUncompress => _inner.autoUncompress;
  @override
  set autoUncompress(bool v) => _inner.autoUncompress = v;
  @override
  Duration? get connectionTimeout => _inner.connectionTimeout;
  @override
  set connectionTimeout(Duration? v) => _inner.connectionTimeout = v;
  @override
  Duration get idleTimeout => _inner.idleTimeout;
  @override
  set idleTimeout(Duration v) => _inner.idleTimeout = v;
  @override
  int? get maxConnectionsPerHost => _inner.maxConnectionsPerHost;
  @override
  set maxConnectionsPerHost(int? v) => _inner.maxConnectionsPerHost = v;
  @override
  String? get userAgent => _inner.userAgent;
  @override
  set userAgent(String? v) => _inner.userAgent = v;

  @override
  void addCredentials(Uri url, String realm, HttpClientCredentials credentials) =>
      _inner.addCredentials(url, realm, credentials);
  @override
  void addProxyCredentials(
    String host,
    int port,
    String realm,
    HttpClientCredentials credentials,
  ) => _inner.addProxyCredentials(host, port, realm, credentials);
  @override
  set authenticate(Future<bool> Function(Uri url, String scheme, String? realm)? f) =>
      _inner.authenticate = f;
  @override
  set authenticateProxy(
    Future<bool> Function(String host, int port, String scheme, String? realm)? f,
  ) => _inner.authenticateProxy = f;
  @override
  set badCertificateCallback(bool Function(X509Certificate cert, String host, int port)? f) =>
      _inner.badCertificateCallback = f;
  @override
  set connectionFactory(
    Future<ConnectionTask<Socket>> Function(Uri url, String? proxyHost, int? proxyPort)? f,
  ) => _inner.connectionFactory = f;
  @override
  set findProxy(String Function(Uri url)? f) => _inner.findProxy = f;
  @override
  set keyLog(Function(String line)? callback) => _inner.keyLog = callback;
}
