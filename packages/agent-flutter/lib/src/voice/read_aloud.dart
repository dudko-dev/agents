// One reading at a time over a list (the chat's answers): a port of the React package's
// `useReadAloud`. `start` stops the one before, `stop` ends it, `dispose` ends it. The engine is
// any [SpeakText] - the device's voices ([createDeviceSpeaker]) or a provider's
// ([createAudioSpeaker]).

import 'package:flutter/foundation.dart';

import 'speak.dart';

export 'browser_speaker.dart' show browserSpeechEngine;
export 'speak.dart';

/// The answer whose last reading failed, with the host's words for it - none when the engine
/// itself failed ([SpeechOutputError]: the chat says its own label).
class ReadAloudFailure {
  const ReadAloudFailure(this.id, [this.message]);
  final String id;
  final String? message;
}

/// The device's languages, in the person's order.
List<String> _deviceLanguages() => [
  for (final l in PlatformDispatcher.instance.locales) l.toLanguageTag(),
];

class _Reading {
  _Reading(this.id);
  final String id;
  SpeechPlayback? handle;
}

/// What a Listen button reads with, and which answer is being read.
class ReadAloudController extends ChangeNotifier {
  ReadAloudController(this.speak, {this.lang, List<String> Function()? languages})
    : _languages = languages ?? _deviceLanguages;

  /// The engine (null: nothing to read with).
  final SpeakText? speak;

  /// The interface's language (BCP-47), the first choice for a text in its script.
  String? lang;
  final List<String> Function() _languages;

  _Reading? _now;
  String? _current;
  ReadAloudState? _state;
  ReadAloudFailure? _failed;
  bool _disposed = false;

  /// The id of what is being read (a message's), or null.
  String? get current => _current;

  /// Where that reading is.
  ReadAloudState? get state => _state;

  /// The id whose last reading failed, until another starts.
  ReadAloudFailure? get failed => _failed;

  void _set(String? current, ReadAloudState? state) {
    _current = current;
    _state = state;
    if (!_disposed) notifyListeners();
  }

  /// Read [text] as [id]: whatever else was being read stops first - one at a time. [written]:
  /// the language it was produced in (`ChatMessageView.lang`), ahead of the interface's.
  void start(String id, String text, {String? written}) {
    final speak = this.speak;
    if (speak == null || _disposed) return;
    stop();
    _failed = null;
    final mine = _Reading(id);
    _now = mine;
    _set(id, ReadAloudState.loading);
    void failWith(Object err) {
      final own = err is! SpeechOutputError;
      final message = own ? (err is SpeechFailure ? err.message : '$err') : null;
      _failed = ReadAloudFailure(id, message != null && message.isNotEmpty ? message : null);
    }

    final SpeechPlayback handle;
    try {
      handle = speak(
        text,
        // The TEXT's language: a Russian answer in an English interface is read in Russian.
        lang: languageOfText(text, [written, lang, ..._languages()]),
        onState: (s) {
          if (identical(_now, mine)) _set(id, s);
        },
      );
    } catch (err) {
      // An engine that cannot even start.
      _now = null;
      failWith(err);
      _set(null, null);
      return;
    }
    mine.handle = handle;
    handle.done.then(
      (_) {
        if (!identical(_now, mine)) return;
        _now = null;
        _set(null, null);
      },
      onError: (Object err) {
        if (!identical(_now, mine)) return;
        _now = null;
        failWith(err);
        _set(null, null);
      },
    );
  }

  void pause() => _now?.handle?.pause();
  void resume() => _now?.handle?.resume();

  void stop() {
    final now = _now;
    _now = null;
    now?.handle?.stop();
    if (_current != null || _state != null) _set(null, null);
  }

  @override
  void dispose() {
    stop();
    _disposed = true;
    super.dispose();
  }
}
