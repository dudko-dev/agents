// The host page AROUND an iframe, posting its page context in: the protocol and its checks, pure
// Dart (the web's `page_env_web.dart` hands it each `message` event). The host page reads its own
// page (with agent-web-ui's collector, say) and posts the result to the frame:
//
//   frame.contentWindow.postMessage(
//     { type: 'dd-agent:page-context', version: 1, context: { path: '/orders', title: 'Orders' } },
//     'https://chat.example',            // the frame's origin: never '*'
//   )
//
// and answers the frame's request, which a send makes (posted to the parent window with each
// allowed origin as the target, never '*'):
//
//   { type: 'dd-agent:page-context-request', version: 1, id: '<id>' }
//   -> { type: 'dd-agent:page-context', version: 1, id: '<id>', context: { ... } }
//
// Guards (each a `guard:` test in `test/page_context_test.dart`): a message only from the PARENT
// window, only from an allowed origin (exact), only of this type and version, a context only as a
// flat map (strings, finite numbers, booleans, null) of string keys, at most 4 x 32 entries, a
// string at most 4000 characters; anything else changes nothing. What is kept is untrusted data:
// the collector caps it and the agent's core cleans it again.

import 'page_context.dart';

/// The type of the host page's message.
const pageContextFrameMessageType = 'dd-agent:page-context';

/// The type of the frame's request.
const pageContextFrameRequestType = 'dd-agent:page-context-request';

/// The protocol's version.
const pageContextFrameVersion = 1;

const _maxEntries = 32 * 4;
const _maxString = 1000 * 4;
const _maxKey = 64;

/// Keeps the last context the host page posted, after the checks.
class FramePageContextReceiver {
  FramePageContextReceiver(this.frame);

  final PageContextFrame frame;
  Map<String, Object?>? _latest;

  /// The last context accepted.
  Map<String, Object?>? get latest => _latest;

  /// A message heard: [fromParent] whether its source is this window's parent (and this window is
  /// in a frame), [origin] the event's origin, [data] its data (dartified). True when it was the
  /// host page's context and is kept; its `id`, if any, is in [lastId].
  bool accept({required bool fromParent, required String origin, required Object? data}) {
    if (!fromParent) return false;
    if (!frame.allowedOrigins.contains(origin)) return false;
    if (data is! Map) return false;
    if (data['type'] != pageContextFrameMessageType) return false;
    final version = data['version'];
    if (version is! num || version != pageContextFrameVersion) return false;
    final raw = data['context'];
    if (raw is! Map) return false;
    final out = <String, Object?>{};
    for (final MapEntry(:key, :value) in raw.entries) {
      if (out.length >= _maxEntries) break;
      if (key is! String || key.isEmpty || key.length > _maxKey) continue;
      if (value == null || value is bool) {
        out[key] = value;
      } else if (value is num) {
        if (value.isFinite) out[key] = value;
      } else if (value is String) {
        out[key] = value.length > _maxString ? value.substring(0, _maxString) : value;
      }
    }
    _latest = out.isEmpty ? null : out;
    final id = data['id'];
    lastId = id is String ? id : null;
    return true;
  }

  /// The `id` of the last message accepted (an answer to a request), or null.
  String? lastId;

  /// The request a send posts to the parent window (to each allowed origin, never '*').
  static Map<String, Object?> request(String id) => {
    'type': pageContextFrameRequestType,
    'version': pageContextFrameVersion,
    'id': id,
  };

  void clear() {
    _latest = null;
    lastId = null;
  }
}
