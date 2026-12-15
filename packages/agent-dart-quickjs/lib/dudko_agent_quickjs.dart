/// QuickJS as the engine of `dudko_agent`'s `run_js` sandbox on the Dart VM (Android, iOS, macOS,
/// Linux, Windows): an isolate per run, a memory limit, a time limit the engine holds itself, no
/// file, network or process access.
///
/// ```dart
/// createAgent(AgentConfig(model: model, sandbox: SandboxConfig(worker: quickJsSandboxWorker())));
/// ```
library;

import 'package:dudko_agent/dudko_agent.dart';

import 'src/guest.dart';

export 'src/guest.dart' show runQuickJsGuest, liveQuickJsRuntimes, guestStackBytes;

/// The engine `sandboxIsolateWorker` builds inside each run's isolate.
Future<SandboxGuest> loadQuickJsEngine() async => runQuickJsGuest;

/// `SandboxConfig.worker` for the VM: a fresh isolate per run, serving the sandbox protocol with
/// QuickJS, killed by the agent at `timeoutMs` + a grace if it ever outlives its own limit.
SandboxPort Function() quickJsSandboxWorker() => sandboxIsolateWorker(loadQuickJsEngine);
