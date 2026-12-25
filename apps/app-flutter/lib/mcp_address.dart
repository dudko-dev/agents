// The app's MCP servers: the package's, with a question before a server on another machine is
// added over plain `http` - what is sent to it crosses networks that are not the person's, where
// anyone on the way can read and change it. This computer and the local network are not asked
// about.

import 'dart:typed_data';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';

import 'app/i18n.dart';

/// Whether [url] is `http` to a host that is neither this device nor on a private network.
bool plainHttpBeyondLocal(String url) {
  final uri = Uri.tryParse(url.trim());
  if (uri == null || uri.scheme != 'http' || uri.host.isEmpty) return false;
  final host = uri.host.toLowerCase();
  // The names of this device and of the local network (RFC 6761, 6762, 8375).
  if (host == 'localhost' || const ['.localhost', '.local', '.home.arpa'].any(host.endsWith)) {
    return false;
  }
  try {
    if (!host.contains(':')) return !_privateV4(Uri.parseIPv4Address(host));
    final b = Uri.parseIPv6Address(host);
    // An IPv4 address written as IPv6 (`::ffff:a.b.c.d`).
    if (b.take(10).every((x) => x == 0) && b[10] == 0xff && b[11] == 0xff) {
      return !_privateV4(b.sublist(12));
    }
    final loopback = b.take(15).every((x) => x == 0) && b[15] == 1;
    // fc00::/7 (unique local), fe80::/10 (link-local).
    return !(loopback || (b[0] & 0xfe) == 0xfc || (b[0] == 0xfe && (b[1] & 0xc0) == 0x80));
  } on FormatException {
    return true; // a name: it may resolve anywhere
  }
}

/// Loopback, the private ranges of RFC 1918 and link-local.
bool _privateV4(List<int> a) {
  final b = Uint8List.fromList(a);
  return b[0] == 127 ||
      b[0] == 10 ||
      (b[0] == 172 && b[1] >= 16 && b[1] < 32) ||
      (b[0] == 192 && b[1] == 168) ||
      (b[0] == 169 && b[1] == 254);
}

/// The person's no to a server reached without encryption.
class McpNotAdded implements Exception {
  @override
  String toString() => tr('fl.mcp.notAdded');
}

class AppMcpServers extends McpServers {
  AppMcpServers({
    required super.vault,
    required super.redirectUrl,
    super.loopbackSignIn,
    super.signInSheet,
    super.httpClient,
    super.clientName,
    super.clientMetadata,
    super.clientMetadataUrl,
    super.appsSupported,
    super.retryAfter,
  });

  /// Asks the person about a plain `http` address beyond the local network (the app sets it).
  /// Without it such a server is not added.
  Future<bool> Function(String url)? askPlainHttp;

  @override
  Future<void> add(McpServerSpec spec, {Map<String, String>? headers}) async {
    // What the package refuses, it refuses itself; this asks about what it would take.
    if (mcpServerUrlProblem(spec.url, spec.auth) == null && plainHttpBeyondLocal(spec.url)) {
      if (!await (askPlainHttp?.call(spec.url.trim()) ?? Future.value(false))) throw McpNotAdded();
    }
    await super.add(spec, headers: headers);
  }

  /// [add] without the question: the person was asked already, or it is what they kept before (a
  /// restored backup), or the build's own.
  Future<void> addAllowed(McpServerSpec spec, {Map<String, String>? headers}) =>
      super.add(spec, headers: headers);
}
