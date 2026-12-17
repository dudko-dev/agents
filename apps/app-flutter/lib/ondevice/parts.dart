// A model on this device made of ONNX parts that the app's own loop runs (the Decisions role's
// classifier, `../decisions/`; pictures on this device, `../pictures/`): its parts by the name the
// loop runs them under, a graph's weights kept apart, the small files the loop reads - and the
// runtime that holds the sessions, on either side of the conditional import (`parts_platform.dart`):
// an isolate over ONNX Runtime's native library off the web, onnxruntime-web's WebAssembly in the
// app's worker on the web. The loop itself runs in the caller, over [SttSessions] (the speech
// models' interface: run a part on tensors, read its outputs).

import 'dart:typed_data';

import '../search/device/catalog.dart';
import '../speech/asr.dart' show SttSessions;

/// A model whose ONNX parts the app's own loop runs.
abstract interface class OrtPartsModel implements DeviceModel {
  /// The ONNX parts the runtime opens, by the name the loop runs them under.
  Map<String, String> get parts;

  /// A part whose weights are a file apart: its path → that file's (the graph names it by the
  /// file's last segment).
  Map<String, String> get externalData;

  /// The small files the loop reads (a tokenizer, a vocabulary), checked like every file.
  List<String> get texts;

  /// Which of the model's weights these are: `q8` - the app's own - or `fp16`, the float16 ones
  /// offered where an execution provider computes them (`accelerator.dart` picks by it).
  String get weights;
}

/// Why the runtime could not run: `missing` (a file is not here, or not its pinned self - then it
/// is deleted) or `failed` (the runtime could not run it).
class PartsError implements Exception {
  const PartsError(this.kind);
  final String kind;
  @override
  String toString() => 'PartsError($kind)';
}

/// The sessions of one model, in an isolate or a worker of their own: [start] checks every file
/// against its pinned SHA-256 and opens the parts (and gives the small files' bytes); [close] ends
/// it all at once - a run in progress fails.
abstract class PartsRuntime implements SttSessions {
  /// Open the model: the small files ([OrtPartsModel.texts]) by path, their bytes checked.
  Future<Map<String, Uint8List>> start();

  /// Let the runtime go (Stop, the model deleted, the app leaving).
  void close();
}
