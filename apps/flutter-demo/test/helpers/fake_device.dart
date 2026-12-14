// A scripted runtime and disk for the model picker's tests: no model file, no engine.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_demo/device_models.dart';

class FakeSession extends OnDeviceSession {
  @override
  int? get contextWindowTokens => 4096;
  @override
  Stream<OnDeviceChunk> generate(OnDeviceRequest request) =>
      Stream.value(const OnDeviceChunk.text('Hello! I run on this device.'));
  bool unloaded = false;
  @override
  Future<void> unload() async => unloaded = true;
}

class FakeHost extends OnDeviceRuntime implements DeviceModelHost {
  FakeHost({this.canRun = true});
  final bool canRun;

  /// What the runtime was asked to load, and what the person agreed to download, in order.
  final loads = <String>[];
  final allowed = <String>[];
  final deleted = <String>[];
  final aborted = <String>[];
  final disk = <String, DeviceModelOnDisk>{};

  /// A load waits here (a download in flight) when set.
  Completer<void>? gate;
  Object? failure;
  double share = 0.45;
  String? pick;
  int picks = 0;

  @override
  OnDeviceRuntime get runtime => this;
  @override
  String get name => 'fake';
  @override
  bool get supported => canRun;
  @override
  String get unsupportedMessage => 'This device has no model.';

  @override
  Future<OnDeviceSession> load(String modelId, OnDeviceLoadOptions options) async {
    loads.add(modelId);
    options.onProgress?.call(OnDeviceLoadProgress(share, 'Downloading'));
    final wait = gate;
    if (wait != null) {
      final stopped = Completer<void>();
      options.abortSignal?.addListener(() {
        if (!stopped.isCompleted) stopped.complete();
      });
      await Future.any([wait.future, stopped.future]);
      if (stopped.isCompleted) {
        aborted.add(modelId);
        // A stopped download keeps its part.
        disk[modelId] = const DeviceModelOnDisk(DeviceModelPresence.partial, 150 * 1000 * 1000);
        throw AbortError();
      }
    }
    if (failure case final err?) throw err;
    for (final spec in curatedDeviceModels) {
      if (spec.id == modelId) {
        disk[modelId] = DeviceModelOnDisk(DeviceModelPresence.ready, spec.bytes);
      }
    }
    return FakeSession();
  }

  @override
  Future<DeviceModelOnDisk> lookup(DeviceModelSpec spec) async =>
      disk[spec.id] ?? DeviceModelOnDisk.none;

  @override
  void allowDownload(DeviceModelSpec spec) => allowed.add(spec.id);

  @override
  Future<void> delete(DeviceModelSpec spec) async {
    deleted.add(spec.id);
    disk.remove(spec.id);
  }

  @override
  Future<String?> pickFile() async {
    picks += 1;
    return pick;
  }
}
