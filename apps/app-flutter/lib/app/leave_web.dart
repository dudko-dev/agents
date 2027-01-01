import 'dart:js_interop';

import 'package:web/web.dart' as web;

/// Asks before the page goes while [losing] says something would be lost. Returns what takes the
/// question back.
void Function()? askBeforeLeaving(bool Function() losing) {
  final ask = ((web.Event event) {
    if (!losing()) return;
    event.preventDefault();
    // Some browsers ask only when this is set too.
    (event as web.BeforeUnloadEvent).returnValue = 'true';
  }).toJS;
  web.window.addEventListener('beforeunload', ask);
  return () => web.window.removeEventListener('beforeunload', ask);
}
