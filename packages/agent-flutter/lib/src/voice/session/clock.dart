// The clock of a voice session and of its transport, when a host gives none: `performance.now` and
// `setTimeout` in agent-web-ui.

import 'dart:async';

final _watch = Stopwatch()..start();

/// A monotonic clock in ms.
num voiceNow() => _watch.elapsedMicroseconds / 1000;

/// A timer; gives what cancels it.
void Function() voiceTimer(void Function() run, num ms) =>
    Timer(Duration(microseconds: (ms * 1000).round()), run).cancel;
