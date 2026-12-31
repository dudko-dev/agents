// Why the browser gave no microphone, so that the conversation says which: not allowed, none, or
// held by another.

import 'package:dudko_agent_flutter/voice_session.dart' show MicError;

/// [thrown]: what `getUserMedia` threw, as text (a `DOMException`'s name leads it).
MicError microphoneRefused(String thrown) {
  bool named(List<String> names) => names.any((n) => thrown.contains(n));
  return MicError(switch (thrown) {
    _ when named(const ['NotAllowedError', 'SecurityError']) => 'not-allowed',
    _ when named(const ['NotFoundError', 'OverconstrainedError']) => 'audio-capture',
    _ when named(const ['NotReadableError', 'AbortError']) => 'busy',
    _ => 'failed',
  }, thrown);
}
