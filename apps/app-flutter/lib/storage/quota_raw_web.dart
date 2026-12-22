// The browser's own words for "no room" (`QuotaExceededError`), as they reach the app: a write
// that threw it (a `DOMException`), or the error of the browser layer that sembast's web database
// stands on (idb_shim), which carries the exception only as its text, "QuotaExceededError: ...".

import 'dart:js_interop';
import 'dart:js_interop_unsafe';

const _name = 'QuotaExceededError';

/// Whether [error] is a browser's "no room" error, as it came.
bool rawQuotaFailure(Object? error) {
  if (error == null) return false;
  try {
    if (error.isA<JSObject>() && (error as JSObject)['name'].dartify() == _name) return true;
  } catch (_) {
    // Nothing of it can be read as a JavaScript value.
  }
  // idb_shim's `DatabaseError` (a refused write of the fallback on the old database) is its own
  // class with the exception's text for its message; its commit-time aborts ("AbortError") lose
  // the cause altogether and are not recognised. Only an error of that kind is looked into.
  if (error is Error) {
    try {
      return error.toString().startsWith('$_name:');
    } catch (_) {
      return false;
    }
  }
  return false;
}
