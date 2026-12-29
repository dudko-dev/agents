/// The device's own text-to-speech voices: Android's `TextToSpeech`, `AVSpeechSynthesizer` on
/// iOS and macOS, `Windows.Media.SpeechSynthesis` on Windows.
///
/// One piece of text is read at a time. Cutting a long text into pieces and choosing a voice are
/// the caller's.
library;

import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

/// A voice of the device, as its platform names it.
@immutable
class DeviceVoice {
  const DeviceVoice({required this.name, required this.locale, this.network = false});

  final String name;

  /// A BCP 47 tag (`en-US`), as the platform gives it.
  final String locale;

  /// The voice is made on a server: the text leaves the device (Android's network voices).
  final bool network;
}

/// The device could not read the text, or could not be asked.
class DeviceTtsException implements Exception {
  const DeviceTtsException(this.message);

  final String message;

  @override
  String toString() => 'DeviceTtsException: $message';
}

/// One piece of text being read.
class _Utterance {
  _Utterance(this.id, this.onStart);

  final int id;
  void Function()? onStart;
  final done = Completer<void>();
  Timer? watch;

  /// Polls in a row that found nothing being read.
  int silent = 0;
}

/// The device's voices.
///
/// Every [speak] ends: when the text has been read, when it is stopped, or with a
/// [DeviceTtsException]. An engine that goes quiet without reporting anything is noticed too: while
/// a text is being read the platform is asked every [pollEvery] whether it is still at it, and
/// [silentPolls] answers of no in a row end the reading with an error.
class DeviceTts {
  DeviceTts({
    this.pollEvery = const Duration(seconds: 2),
    this.silentPolls = 5,
    this.voicesTimeout = const Duration(seconds: 15),
  });

  /// The channel the native sides answer on.
  @visibleForTesting
  static const channel = MethodChannel('dev.dudko.agent/tts');

  final Duration pollEvery;
  final int silentPolls;
  final Duration voicesTimeout;

  int _ids = 0;
  _Utterance? _current;

  /// The voices the device offers now.
  Future<List<DeviceVoice>> voices() async {
    final List<Object?>? raw;
    try {
      raw = await channel.invokeListMethod<Object?>('voices').timeout(voicesTimeout);
    } on TimeoutException {
      throw const DeviceTtsException('the voices did not come');
    } on PlatformException catch (e) {
      throw DeviceTtsException(e.message ?? e.code);
    } on MissingPluginException {
      throw const DeviceTtsException('no text-to-speech on this platform');
    }
    return [
      for (final Object? voice in raw ?? const <Object?>[])
        if (voice is Map && voice['name'] is String && voice['locale'] is String)
          DeviceVoice(
            name: voice['name'] as String,
            locale: voice['locale'] as String,
            network: voice['network'] == true,
          ),
    ];
  }

  /// Reads [text] with [voice]; without it (or when the device no longer has it) with a voice of
  /// [language], else with the device's default one. Completes when the text has been read to the
  /// end or stopped - by [stop] or by the next [speak]. [onStart] is called when it is first heard.
  Future<void> speak(
    String text, {
    DeviceVoice? voice,
    String? language,
    void Function()? onStart,
  }) {
    // The piece before this one is over: the platform drops it for the new one.
    _settle(_current);
    final utterance = _current = _Utterance(++_ids, onStart);
    channel.setMethodCallHandler(_onCall);
    utterance.watch = Timer.periodic(pollEvery, (_) => unawaited(_poll(utterance)));
    unawaited(
      channel
          .invokeMethod<void>('speak', <String, Object?>{
            'id': utterance.id,
            'text': text,
            if (voice != null) 'voice': {'name': voice.name, 'locale': voice.locale},
            'language': ?language,
          })
          .then(
            (_) => _settle(utterance),
            onError: (Object error) => _settle(utterance, DeviceTtsException(_reason(error))),
          ),
    );
    return utterance.done.future;
  }

  /// Stops what is being read: its [speak] completes at once.
  Future<void> stop() async {
    _settle(_current);
    await _stopPlatform();
  }

  Future<void> _stopPlatform() async {
    try {
      await channel.invokeMethod<void>('stop');
    } on PlatformException catch (e) {
      debugPrint('text-to-speech did not stop: ${e.message ?? e.code}');
    } on MissingPluginException {
      // Nothing was ever read here.
    }
  }

  void _settle(_Utterance? utterance, [DeviceTtsException? error]) {
    if (utterance == null || utterance.done.isCompleted) return;
    utterance.watch?.cancel();
    if (identical(_current, utterance)) _current = null;
    if (error == null) {
      utterance.done.complete();
    } else {
      utterance.done.completeError(error);
    }
  }

  Future<void> _poll(_Utterance utterance) async {
    var speaking = false;
    try {
      speaking =
          await channel.invokeMethod<bool>('speaking', {'id': utterance.id}).timeout(pollEvery) ??
          false;
    } on Object {
      // No answer is a no.
    }
    if (!identical(_current, utterance)) return;
    utterance.silent = speaking ? 0 : utterance.silent + 1;
    if (utterance.silent < silentPolls) return;
    _settle(utterance, const DeviceTtsException('the voice stopped without saying so'));
    await _stopPlatform();
  }

  Future<void> _onCall(MethodCall call) async {
    final arguments = call.arguments;
    final current = _current;
    if (call.method != 'start' || arguments is! Map || arguments['id'] != current?.id) return;
    final onStart = current?.onStart;
    current?.onStart = null;
    onStart?.call();
  }

  static String _reason(Object error) => switch (error) {
    PlatformException e => e.message ?? e.code,
    MissingPluginException _ => 'no text-to-speech on this platform',
    _ => '$error',
  };
}
