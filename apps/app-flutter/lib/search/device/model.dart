// The on-device embedding model's state as Settings shows it (the app's `useDeviceModel`):
// checking, not here, downloading (how far), whole on the device, stopped, failed - with the ONE
// call that downloads (only with the consent's yes), Stop, and Delete. And the [Embedder] that
// search by meaning uses while it is set to this device (`local`: nothing sent, nothing counted).

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart' show AbortController, AbortSignal;
import 'package:flutter/foundation.dart';

import '../embed.dart';
import '../vectors.dart' show EmbeddingLimits;
import 'catalog.dart';
import 'download.dart';
import 'engine.dart';

/// 'unknown' | 'missing' | 'downloading' | 'ready' | 'stopped' | 'failed'
typedef DeviceModelPhase = String;

class DeviceModelStatus {
  const DeviceModelStatus(this.phase, {this.loaded = 0, this.total = 0, this.refused});
  final DeviceModelPhase phase;
  final int loaded;
  final int total;

  /// Why the last download was refused (`DownloadRefused.reason`), when it was.
  final String? refused;

  bool get ready => phase == 'ready';
}

/// One model on the device: its files' state, its download (only with the consent's yes), Stop and
/// Delete. The runtime that uses the files is the subclass's ([DeviceModelController] for search by
/// meaning, `DeviceSpeechController` for speech to text).
abstract class DeviceFilesController extends ChangeNotifier {
  DeviceFilesController({required Future<ModelFileStore> Function() store, required this.fetch})
    : _storeOf = store;

  DeviceModel get model;
  final Future<ModelFileStore> Function() _storeOf;
  final ModelFetch fetch;

  var _status = const DeviceModelStatus('unknown');
  DeviceModelStatus get status => _status;
  ModelFileStore? _store;
  AbortController? _download;
  var _disposed = false;

  Future<ModelFileStore> theStore() async => _store ??= await _storeOf();

  void _set(DeviceModelStatus s) {
    if (_disposed) return;
    _status = s;
    notifyListeners();
  }

  /// The other offered models whose files may be this one's too (a voice model's phoneme data):
  /// Delete keeps what they still read.
  @protected
  Iterable<DeviceModel> get sharesWith => const [];

  /// Let the runtime go: its files are about to be deleted (or the app is leaving).
  @protected
  void closeEngine();

  /// Read whether the files are here (no request: the store only).
  Future<void> refresh() async {
    if (_download != null) return;
    try {
      final kept = await modelKept(model, await theStore());
      if (_download != null) return;
      _set(DeviceModelStatus(kept ? 'ready' : 'missing', total: model.bytes));
    } catch (_) {
      _set(DeviceModelStatus('missing', total: model.bytes));
    }
  }

  /// Download what is not here yet - [consent] is the person's yes from the consent's confirm.
  Future<void> download(DownloadConsent consent) async {
    if (_download != null) return;
    final controller = AbortController();
    _download = controller;
    _set(DeviceModelStatus('downloading', total: model.bytes));
    try {
      await downloadDeviceModel(
        model,
        consent: consent,
        fetch: fetch,
        store: await theStore(),
        signal: controller.signal,
        onProgress: (loaded, total) {
          if (_download == controller) {
            _set(DeviceModelStatus('downloading', loaded: loaded, total: total));
          }
        },
      );
      _download = null;
      _set(DeviceModelStatus('ready', loaded: model.bytes, total: model.bytes));
    } on DownloadStopped {
      _download = null;
      _set(DeviceModelStatus('stopped', total: model.bytes));
    } on DownloadRefused catch (e) {
      _download = null;
      _set(DeviceModelStatus('failed', total: model.bytes, refused: e.reason));
    } catch (_) {
      _download = null;
      _set(DeviceModelStatus(controller.signal.aborted ? 'stopped' : 'failed', total: model.bytes));
    }
  }

  /// Stop the download: the files that arrived whole are kept.
  void stop() => _download?.abort();

  /// Delete the model from this device.
  Future<void> delete() async {
    _download?.abort();
    _download = null;
    closeEngine();
    await deleteModel(model, await theStore(), others: sharesWith);
    _set(DeviceModelStatus('missing', total: model.bytes));
  }

  /// Bytes the model takes on the device (its files that are here).
  Future<int> bytesHere() async {
    final store = await theStore();
    var n = 0;
    for (final f in model.files) {
      n += await store.sizeOf(fileUrl(model, f)) ?? 0;
    }
    return n;
  }

  /// A file the runtime found missing or broken: read the state again.
  @protected
  void lost() => unawaited(refresh());

  @override
  void dispose() {
    _disposed = true;
    _download?.abort();
    closeEngine();
    super.dispose();
  }
}

/// Search by meaning's model on the device: its files and its runtime.
class DeviceModelController extends DeviceFilesController {
  DeviceModelController({
    required this.model,
    required super.store,
    required super.fetch,
    required this.engineOf,
  });

  @override
  final DeviceEmbeddingModel model;
  final E5Engine Function(DeviceEmbeddingModel model, ModelFileStore store) engineOf;
  E5Engine? _engine;

  @override
  void closeEngine() {
    _engine?.close();
    _engine = null;
  }

  /// The runtime, started on first use.
  E5Engine engine(ModelFileStore store) => _engine ??= engineOf(model, store);

  /// The embedder of search by meaning on this device.
  Embedder embedder() => DeviceEmbedder(
    key: deviceEmbeddingKey(model),
    run: (inputs) async {
      final engine = this.engine(await theStore());
      try {
        return await engine.embed(inputs);
      } on E5EngineError catch (e) {
        if (e.kind == 'missing') {
          _engine = null;
          lost();
        }
        rethrow;
      }
    },
  );
}

/// The app's `deviceEmbedder`: each text in pieces that fit e5's window whole, the pieces in
/// batches of [deviceEmbedBatch] to the model (prefixed for their purpose), a text's vector the
/// mean of its pieces'; a failure is `device-missing` or `device-failed`.
class DeviceEmbedder implements LocalEmbedder {
  DeviceEmbedder({required this.key, required this.run});

  @override
  final String key;

  /// The model: prefixed inputs to unit vectors.
  final Future<List<List<double>>> Function(List<String> inputs) run;

  @override
  int get maxPerCall =>
      deviceEmbedBatch < EmbeddingLimits.perRequest ? deviceEmbedBatch : EmbeddingLimits.perRequest;

  @override
  Future<({List<List<num>> vectors, int? tokens})> embed(
    List<String> texts,
    EmbedPurpose purpose,
    AbortSignal signal,
  ) async {
    try {
      final split = [for (final t in texts) splitForWindow(t)];
      final pieces = [for (final s in split) ...s];
      final vectors = <List<double>>[];
      for (var at = 0; at < pieces.length; at += deviceEmbedBatch) {
        if (signal.aborted) throw signal.reason ?? const EmbedError('failed');
        final end = at + deviceEmbedBatch < pieces.length ? at + deviceEmbedBatch : pieces.length;
        vectors.addAll(await run([for (final p in pieces.sublist(at, end)) e5Input(purpose, p)]));
      }
      if (vectors.length != pieces.length) throw const E5EngineError('failed');
      var n = 0;
      final out = <List<num>>[];
      for (final s in split) {
        out.add(meanVector(vectors.sublist(n, n + s.length)));
        n += s.length;
      }
      // Free and on the device: no token is charged or counted.
      return (vectors: out, tokens: 0);
    } catch (e) {
      if (signal.aborted) rethrow;
      throw EmbedError(
        e is E5EngineError && e.kind == 'missing' ? 'device-missing' : 'device-failed',
      );
    }
  }
}
