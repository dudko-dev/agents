import '../tools/tool.dart';
import 'protocol.dart';
import 'worker.dart';

/// An isolate serving subagent tasks (the VM only).
SubagentWorkerPort Function() subagentIsolateWorker({
  SubagentModelResolver? resolveModel,
  ToolSet? tools,
}) => throw UnsupportedError('subagentIsolateWorker: isolates exist only on the VM');
