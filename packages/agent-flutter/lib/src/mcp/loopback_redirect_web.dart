// The web build has no loopback listener: it signs in with its page redirect (`web/auth.html`).

/// The path the authorization server sends the person back to.
const mcpLoopbackCallbackPath = '/callback';

/// The registered loopback redirect URI (unused on the web).
const mcpLoopbackRedirectUrl = 'http://127.0.0.1$mcpLoopbackCallbackPath';

/// Not on the web.
class McpLoopbackRedirect {
  McpLoopbackRedirect._();

  static Future<McpLoopbackRedirect> bind({Duration timeout = const Duration(minutes: 5)}) =>
      throw UnsupportedError('no loopback listener on the web');

  int get port => throw UnsupportedError('no loopback listener on the web');
  Uri get redirectUri => throw UnsupportedError('no loopback listener on the web');
  void expect(String state) => throw UnsupportedError('no loopback listener on the web');
  Future<Uri> get answer => throw UnsupportedError('no loopback listener on the web');
  Future<void> close() async {}
}

/// The web never signs in through a loopback redirect.
bool mcpLoopbackSignInPlatform() => false;
