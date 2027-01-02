// The browser's `devicechange`, as agent-web-ui's `voice/turns.ts` takes it.

import 'dart:js_interop';

import 'package:web/web.dart' as web;

/// Calls [changed] when the browser's sound devices changed, until the returned release is called.
/// Where the browser has no media devices (a page not served securely), nothing is told.
void Function() platformDeviceChange(void Function() changed) {
  final listener = ((web.Event _) => changed()).toJS;
  try {
    final media = web.window.navigator.mediaDevices;
    media.addEventListener('devicechange', listener);
    return () => media.removeEventListener('devicechange', listener);
  } catch (_) {
    return () {};
  }
}
