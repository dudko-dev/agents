// The worker a subagent runs isolated in, for the platform the app is compiled for: an isolate
// on the VM. On the web there is none (a Dart Web Worker would be a second compiled program):
// `subagentIsolateWorker` throws there and a subagent runs in-process.
export 'workers_stub.dart' if (dart.library.isolate) 'workers_io.dart';
