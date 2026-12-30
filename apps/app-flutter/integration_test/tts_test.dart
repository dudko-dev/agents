// Read aloud for real: the plugin of this repository on the system that runs the test, with that
// system's own voices (flutter-platforms.yml: macOS and Windows).
//
// On macOS the readings must be heard to their end. A Windows Server runner may have no voice or
// no audio device: there every reading must still end - read, or failed with the plugin's error.

import 'dart:async';
import 'dart:io';

import 'package:dudko_agent_flutter_tts/dudko_agent_flutter_tts.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';

/// Longer than the plugin's own patience with a silent engine: a reading that neither ends nor
/// fails in this time fails the test.
const _patience = Duration(seconds: 60);

final _long = List.filled(60, 'This sentence is read aloud until it is stopped.').join(' ');

/// How a reading ended: null when it ended, else the plugin's error.
Future<String?> _outcome(Future<void> reading) async {
  try {
    await reading.timeout(_patience);
    return null;
  } on DeviceTtsException catch (e) {
    return e.message;
  }
}

/// Where the system can be counted on to speak.
void _expectRead(String? error, String what) {
  debugPrint('$what: ${error ?? 'ended'}');
  if (Platform.isMacOS) expect(error, isNull, reason: what);
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('the system lists its voices', (tester) async {
    final voices = await DeviceTts().voices();
    debugPrint('${voices.length} voices: ${voices.take(5).map((v) => '${v.name}|${v.locale}')}');
    if (Platform.isMacOS) expect(voices, isNotEmpty);
    for (final voice in voices) {
      expect(voice.name, isNotEmpty);
      expect(voice.locale, isNotEmpty);
    }
  });

  testWidgets('a text is read to its end: a listed voice, a language, a voice gone', (
    tester,
  ) async {
    final tts = DeviceTts();
    final english = (await tts.voices()).where((v) => v.locale.startsWith('en')).toList();

    var started = false;
    _expectRead(await _outcome(tts.speak('One.', onStart: () => started = true)), 'the default');
    if (Platform.isMacOS) expect(started, isTrue);
    if (english.isNotEmpty) {
      _expectRead(await _outcome(tts.speak('Two.', voice: english.first)), 'a listed voice');
    }
    _expectRead(
      await _outcome(
        tts.speak(
          'Three.',
          voice: const DeviceVoice(name: 'No such voice', locale: 'xx-XX'),
          language: 'en',
        ),
      ),
      'a voice the system does not have',
    );
    _expectRead(await _outcome(tts.speak('   ')), 'nothing but blanks');
  });

  testWidgets('a long reading is stopped, or replaced, and the next one is read', (tester) async {
    final tts = DeviceTts();

    var started = Completer<void>();
    final stopped = _outcome(tts.speak(_long, onStart: () => started.complete()));
    await Future.any([started.future, stopped, Future<void>.delayed(const Duration(seconds: 20))]);
    await tts.stop().timeout(const Duration(seconds: 10));
    _expectRead(await stopped, 'stopped');
    _expectRead(await _outcome(tts.speak('Four.')), 'after a stop');

    started = Completer<void>();
    final replaced = _outcome(tts.speak(_long, onStart: () => started.complete()));
    await Future.any([started.future, replaced, Future<void>.delayed(const Duration(seconds: 20))]);
    final next = _outcome(tts.speak('Five.'));
    _expectRead(await replaced, 'replaced');
    _expectRead(await next, 'the replacement');
  });
}
