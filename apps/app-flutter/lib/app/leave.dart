// The browser's own question before the page goes - the tab closed, loaded again, another
// address -, asked while something would be lost. Off the web there is no page: the app itself
// asks before a desktop quits and before Android's Back leaves it.

export 'leave_stub.dart' if (dart.library.js_interop) 'leave_web.dart';
