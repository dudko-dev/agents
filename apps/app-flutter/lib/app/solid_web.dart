// On the web: the browser's `prefers-reduced-transparency: reduce` and `prefers-contrast: more`,
// followed as they change (`solid.dart`). A browser that knows neither query matches neither.

import 'dart:js_interop';

import 'package:flutter/foundation.dart';
import 'package:web/web.dart' as web;

const _query = '(prefers-reduced-transparency: reduce), (prefers-contrast: more)';

/// The browser asks for less transparency or more contrast.
final ValueListenable<bool> systemAsksSolid = _watch();

ValueListenable<bool> _watch() {
  final query = web.window.matchMedia(_query);
  final asks = ValueNotifier(query.matches);
  query.addEventListener('change', ((web.Event _) => asks.value = query.matches).toJS);
  return asks;
}
