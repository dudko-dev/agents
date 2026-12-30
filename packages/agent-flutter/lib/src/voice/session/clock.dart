// The clock of a voice session and of its transport, when a host gives none: `performance.now` and
// `setTimeout` in agent-web-ui.

import 'dart:async';

final _watch = Stopwatch()..start();

/// A monotonic clock in ms.
num voiceNow() => _watch.elapsedMicroseconds / 1000;

/// A timer; gives what cancels it. As `setTimeout`: a time it cannot hold (infinity, 25 days) runs
/// at once, so that what waits for it - a question, a goodbye - ends instead of staying open.
void Function() voiceTimer(void Function() run, num ms) => Timer(
  ms < 0x80000000 ? Duration(microseconds: (ms * 1000).round()) : Duration.zero,
  run,
).cancel;
