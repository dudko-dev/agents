// The MCP sign-in's sheet on iOS 16.4 to 17.3 (`appMcpSignInFor`'s `sheet`): the authorization
// page in an `ASWebAuthenticationSession` that watches for NO callback, opened and closed through
// a method channel of the app's own (its Swift side is `McpSignInSheet` in
// ios/Runner/AppDelegate.swift). The answer never comes through the sheet: it comes to the
// package's loopback listener on 127.0.0.1, inside the app, and the sign-in then closes the sheet.
//
// - `open` {url}: shows the sheet; the call answers when the sheet is gone - null after `close`,
//   the error `CANCELED` when the person closed it, another error when it could not be shown
//   (`BUSY`: one is shown already). The URL is the authorization page the package built, https.
// - `close`: closes the sheet that is shown, if any (nothing otherwise).

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show McpSignInSheet;
import 'package:flutter/services.dart';

/// The channel's name, the same in AppDelegate.swift.
const appSignInSheetChannel = 'dev.dudko.agent/mcp-sign-in-sheet';

/// The app's sheet over [channel] (`appSignInSheetChannel` by default).
class AppSignInSheet implements McpSignInSheet {
  AppSignInSheet({MethodChannel? channel})
    : _channel = channel ?? const MethodChannel(appSignInSheetChannel);

  final MethodChannel _channel;

  @override
  Future<void> open(Uri url) async {
    if (url.scheme != 'https') {
      throw ArgumentError('the sign-in sheet opens an https page only: $url');
    }
    await _channel.invokeMethod<void>('open', {'url': '$url'});
  }

  @override
  Future<void> close() => _channel.invokeMethod<void>('close');
}
