// The browser's Screen Wake Lock, as agent-web-ui's `voice/turns.ts` takes it.

import 'dart:async';
import 'dart:js_interop';

import 'package:web/web.dart' as web;

/// Keeps the screen on until the returned release is called. The browser lets a lock go when the
/// page is hidden, so it is taken again when the page is seen. Where the browser has none, or
/// refuses, nothing is kept.
Future<void Function()?> platformWakeLock() async {
  web.WakeLockSentinel? lock;
  var released = false;
  void letGo() {
    lock?.release().toDart.ignore();
    lock = null;
  }

  Future<void> take() async {
    try {
      final got = await web.window.navigator.wakeLock.request('screen').toDart;
      if (released) {
        got.release().toDart.ignore();
      } else {
        letGo();
        lock = got;
      }
    } catch (_) {
      // None here, or refused (a low battery).
    }
  }

  final seen = ((web.Event _) {
    if (web.document.visibilityState == 'visible') unawaited(take());
  }).toJS;
  web.document.addEventListener('visibilitychange', seen);
  await take();
  return () {
    released = true;
    web.document.removeEventListener('visibilitychange', seen);
    letGo();
  };
}
