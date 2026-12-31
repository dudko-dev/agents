// A picture a provider did not make, said under the answer in the app's words (the web app's
// `watchImageModel` and `ImageRefused`). From the status alone: a provider's own text can echo
// what was sent.

import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart';

import '../app/words.dart' show providerErrorText;
import '../app/i18n.dart';

/// [model], with a call that failed reported: the reason in words. A stopped run is none.
class WatchedImageModel implements ImageModel {
  WatchedImageModel(this.model, {required this.onRefused, this.ownServer = false});
  final ImageModel model;
  final void Function(String reason) onRefused;

  /// Made by the person's own server: an unanswered call is said as that.
  final bool ownServer;

  @override
  String get provider => model.provider;
  @override
  String get modelId => model.modelId;
  @override
  bool? get supportsFileInputs => model.supportsFileInputs;

  @override
  Future<Uint8List> generate(ImageRequest request, AbortSignal signal) async {
    try {
      return await model.generate(request, signal);
    } catch (e) {
      if (!signal.aborted) onRefused(imageRefusalWords(e, ownServer: ownServer));
      rethrow;
    }
  }
}

/// Why the picture was not made.
String imageRefusalWords(Object error, {bool ownServer = false}) {
  if (error is StateError) {
    // The core's "<provider> answered <status>"; else an answer with no picture in it.
    final status = RegExp(r' answered (\d{3})$').firstMatch(error.message);
    return providerErrorText(
      status == null ? ProviderError('bad-response') : errorOfStatus(int.parse(status[1]!)),
    );
  }
  return ownServer ? tr('err.localRun') : providerErrorText(ProviderError('network'));
}
