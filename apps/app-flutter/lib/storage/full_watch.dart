// The two handlers every error of the app passes, taught to tell a full storage: a framework error
// (`FlutterError.onError`: a save that its caller caught and reported, as the chat's) and an
// uncaught async one (`PlatformDispatcher.instance.onError`).
//
// Nothing is taken from either: each goes on to the handler that was there, with the same report,
// and answers what that one answered (an async error nobody handled stays unhandled).
//
// The browser build never calls the second one: the web engine stores it and does not use it
// (flutter/flutter#100277), so an uncaught async error of a save on the web reaches only the
// console. The stores report their refused writes themselves for that (`full.dart`).

import 'dart:ui' show ErrorCallback, PlatformDispatcher;

import 'package:flutter/foundation.dart'
    show FlutterError, FlutterErrorDetails, FlutterExceptionHandler;

import 'full.dart';

var _watching = 0;
FlutterExceptionHandler? _flutterBefore;
ErrorCallback? _platformBefore;

/// Put the handlers in (once, whatever the number of calls). Returns what puts the old ones back
/// (when the last of the calls has).
void Function() watchStorageFull() {
  if (_watching == 0) {
    final flutterBefore = _flutterBefore = FlutterError.onError;
    final platformBefore = _platformBefore = PlatformDispatcher.instance.onError;
    FlutterError.onError = (FlutterErrorDetails details) {
      StorageFull.report(details.exception);
      flutterBefore?.call(details);
    };
    PlatformDispatcher.instance.onError = (Object error, StackTrace stack) {
      StorageFull.report(error);
      return platformBefore?.call(error, stack) ?? false;
    };
  }
  _watching++;
  var stopped = false;
  return () {
    if (stopped) return;
    stopped = true;
    if (--_watching == 0) {
      FlutterError.onError = _flutterBefore;
      PlatformDispatcher.instance.onError = _platformBefore;
    }
  };
}
