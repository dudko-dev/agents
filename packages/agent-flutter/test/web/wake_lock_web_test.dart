// The screen lock of voice turn by turn in a browser, over a `navigator.wakeLock` that counts.
@TestOn('browser')
library;

import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:dudko_agent_flutter/src/voice/session/wake_lock_web.dart';
import 'package:flutter_test/flutter_test.dart';

void _js(String code) => globalContext.callMethod('eval'.toJS, code.toJS);

int _count(String name) =>
    (globalContext.getProperty<JSObject>('locks'.toJS).getProperty<JSNumber>(name.toJS)).toDartInt;

Future<void> _settle() => Future<void>.delayed(const Duration(milliseconds: 20));

void main() {
  void browser({bool refuses = false}) => _js('''
    window.locks = { taken: 0, released: 0 };
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => {
      if ($refuses) throw new Error('low battery');
      window.locks.taken++;
      return { release: async () => void window.locks.released++ };
    } } });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  ''');

  test('the screen is held until it is let go, and taken again when the page is seen', () async {
    browser();
    final release = await platformWakeLock();
    expect(_count('taken'), 1);
    _js("document.dispatchEvent(new Event('visibilitychange'))");
    await _settle();
    expect([_count('taken'), _count('released')], [2, 1]);
    release!();
    expect(_count('released'), 2);
    _js("document.dispatchEvent(new Event('visibilitychange'))");
    await _settle();
    expect(_count('taken'), 2, reason: 'let go for good');
  });

  test('a browser that refuses keeps nothing, and nothing fails', () async {
    browser(refuses: true);
    final release = await platformWakeLock();
    release!();
    expect(_count('taken'), 0);
  });
}
