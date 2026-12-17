// Where a page context is read: the page on Flutter web (`page_env_web.dart`: the document the
// Flutter view is in, and the host page around an iframe), the device elsewhere
// (`page_env_io.dart`: the window's size, the system's colours, the time - no page).
export 'page_env_io.dart' if (dart.library.js_interop) 'page_env_web.dart';
