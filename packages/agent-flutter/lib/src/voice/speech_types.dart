// The recognizer seam's types (agent-web-ui's `voice/recognizer.ts`: `SpeechRecognizerLike`).

/// One phrase of a result event.
class SpeechResultLike {
  const SpeechResultLike(this.transcript, {required this.isFinal});
  final String transcript;
  final bool isFinal;
}

/// What a recognizer heard: the phrases from [resultIndex] on are new or changed.
class SpeechResultEventLike {
  const SpeechResultEventLike({this.resultIndex = 0, required this.results});
  final int resultIndex;
  final List<SpeechResultLike> results;
}

/// A recognizer's error: [error] is the Web Speech API's code (`not-allowed`, `audio-capture`,
/// `network`, ...) or a recognizer's own; [message], when given, is what to say - in the host's
/// words.
class SpeechErrorLike {
  const SpeechErrorLike({this.error, this.message});
  final String? error;
  final String? message;
}

/// The slice of the Web Speech API recognizer the composer's mic drives. One object is one
/// dictation: `start`, results, `stop` (the last words still come), `onend`.
abstract class SpeechRecognizerLike {
  /// BCP-47.
  String lang = '';
  bool continuous = true;
  bool interimResults = false;

  /// Start listening: the microphone is asked for HERE, never before.
  void start();

  /// Stop listening; what was heard is still delivered, then [onend].
  void stop();

  /// Drop the dictation: the microphone is let go, nothing more is delivered.
  void abort() {}
  void Function(SpeechResultEventLike ev)? onresult;
  void Function(SpeechErrorLike ev)? onerror;
  void Function()? onend;
}
