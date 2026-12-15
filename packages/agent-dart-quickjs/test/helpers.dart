import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_quickjs/dudko_agent_quickjs.dart';

/// One run straight on the engine, in this isolate (the guest's result as the engine returns it).
Future<Map<Object?, Object?>> guest(
  String code, {
  int timeoutMs = 2000,
  int memoryLimitBytes = 32 << 20,
  int maxOutputChars = 8000,
  Map<String, String>? modules,
  List<String>? hostOps,
  SandboxHostCall? hostCall,
  String? filename,
  void Function()? onStart,
}) async {
  final r = await runQuickJsGuest(
    SandboxRequest(
      code: code,
      filename: filename,
      limits: SandboxLimits(
        timeoutMs: timeoutMs,
        memoryLimitBytes: memoryLimitBytes,
        maxOutputChars: maxOutputChars,
        maxCodeChars: 1000000,
      ),
      modules: modules,
      hostOps: hostOps,
    ).toJson(),
    onStart: onStart ?? () {},
    hostCall: hostCall,
  );
  return r! as Map<Object?, Object?>;
}

/// One run through the agent's side of the protocol, in an isolate of its own.
Future<SandboxResult> inWorker(
  String code, {
  int timeoutMs = 2000,
  Map<String, String>? modules,
  List<String>? hostOps,
  SandboxHostCall? hostCall,
  AbortSignal? signal,
  int graceMs = 1000,
}) => runInWorker(
  quickJsSandboxWorker()(),
  SandboxRequest(
    code: code,
    limits: resolveSandboxLimits(timeoutMs: timeoutMs),
    modules: modules,
    hostOps: hostOps,
  ),
  hostCall: hostCall,
  signal: signal,
  graceMs: graceMs,
);

Map<Object?, Object?> errorOf(Map<Object?, Object?> r) => r['error']! as Map<Object?, Object?>;

String show(Object? r) => const JsonEncoder.withIndent(' ').convert(r);
