// Changes to the browser's own objects that web tests make to simulate what a browser does: a
// write refused for want of room, a write cut short.

import 'dart:js_interop';
import 'dart:js_interop_unsafe';

/// Runs [body] with a change to the browser's own objects, as JavaScript: [patch] is the body of a
/// function that makes it and returns a function that puts it back.
Future<T> withPatch<T>(String patch, Future<T> Function() body) async {
  final restore = installPatch(patch);
  try {
    return await body();
  } finally {
    restore();
  }
}

/// The change [patch] makes (see [withPatch]), left in place until the function it returns is called.
void Function() installPatch(String patch) {
  final restore = globalContext.callMethod<JSFunction>('eval'.toJS, '(() => { $patch })()'.toJS);
  return () => restore.callAsFunction();
}

/// The browser refuses a write to [database], after [after] writes to it, as it does when the
/// origin's quota is used up: the write throws a `QuotaExceededError` (what was written before
/// stays).
String quotaExceeded(String database, {int after = 1}) =>
    '''
  const proto = IDBObjectStore.prototype; const put = proto.put; const add = proto.add;
  let writes = 0;
  const guard = (original) => function (...args) {
    if (this.transaction.db.name === '$database' && ++writes > $after) {
      throw new DOMException('the quota is used up', 'QuotaExceededError');
    }
    return original.apply(this, args);
  };
  proto.put = guard(put); proto.add = guard(add);
  return () => { proto.put = put; proto.add = add; };
''';
