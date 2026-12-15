// The workers a sandbox runs its guest in, for the platform the app is compiled for: a Web
// Worker on the web, an isolate on the VM. Each factory exists everywhere and throws an
// UnsupportedError where its kind of worker does not.
export 'workers_stub.dart'
    if (dart.library.js_interop) 'workers_web.dart'
    if (dart.library.isolate) 'workers_io.dart';
