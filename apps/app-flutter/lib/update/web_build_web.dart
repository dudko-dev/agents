// The page in the browser: its build is in its own `<meta name="app-build">`, the server's in the
// same page asked for again.

import 'dart:js_interop';

import 'package:web/web.dart' as web;

import 'web_update.dart';

WebBuild? platformWebBuild() => _PageBuild();

/// Where the last reload without a press is noted: the build it was for, and when.
const _turnKey = 'agent-app-flutter:reloaded-for';
const _turnEvery = Duration(minutes: 5);

class _PageBuild implements WebBuild {
  @override
  late final String? running = web.document
      .querySelector('meta[name="app-build"]')
      ?.getAttribute('content');

  @override
  Future<String?> latest() async {
    try {
      final response = await web.window
          .fetch(web.document.baseURI.toJS, web.RequestInit(cache: 'no-store'))
          .toDart
          .timeout(const Duration(seconds: 20));
      if (!response.ok) return null;
      return buildOf((await response.text().toDart).toDart);
    } catch (_) {
      return null;
    }
  }

  @override
  void reload() => web.window.location.reload();

  @override
  bool takeTurn(String build) {
    try {
      final at = DateTime.now().millisecondsSinceEpoch;
      final last = web.window.sessionStorage.getItem(_turnKey)?.split(' ');
      if (last != null &&
          last.first == build &&
          (at - int.parse(last.last)).abs() < _turnEvery.inMilliseconds) {
        return false;
      }
      web.window.sessionStorage.setItem(_turnKey, '$build $at');
      return true;
    } catch (_) {
      // Where it cannot be noted it cannot be kept to once: the person presses.
      return false;
    }
  }
}
