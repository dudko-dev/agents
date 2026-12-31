// Read aloud off the web: the device's voices through dudko_agent_flutter_tts (Android, iOS,
// macOS, Windows) or speech-dispatcher's spd-say (Linux, when it is installed); a provider's voice through
// audioplayers - from the bytes on Android and Windows, from a file of its own on iOS, macOS and
// Linux (their players read files), deleted once the piece is over.

import 'dart:io';
import 'dart:math';

import 'package:audioplayers/audioplayers.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart'
    show DeviceSpeechEngine, SpeechAudio, SpeechAudioPlayer;
import 'package:flutter/foundation.dart';
import 'package:path_provider/path_provider.dart';

import 'audio_player.dart';
import 'live_audio/headphones.dart';
import 'spd_say.dart';
import 'tts_plugin.dart';

/// The device's voices; null where there are none the app can drive (Linux without spd-say).
DeviceSpeechEngine? platformSpeechEngine({TargetPlatform? platform}) =>
    switch (platform ?? defaultTargetPlatform) {
      TargetPlatform.android ||
      TargetPlatform.iOS ||
      TargetPlatform.macOS ||
      TargetPlatform.windows => PluginSpeechEngine(),
      TargetPlatform.linux => switch (findSpdSay()) {
        final String path => SpdSayEngine(path),
        null => null,
      },
      _ => null,
    };

/// A player of a provider's voice, one per reading.
SpeechAudioPlayer platformAudioPlayer() => AudioPlayersSpeech(
  sourceOf: switch (defaultTargetPlatform) {
    TargetPlatform.iOS || TargetPlatform.macOS || TargetPlatform.linux => fileSource,
    _ => bytesSource,
  },
);

/// The player of a provider's voice in a conversation. The microphone is open meanwhile, so it
/// takes no audio focus (Android: `record` pauses the microphone on a focus loss) and keeps the
/// session the microphone needs: a call's mode on Android, play-and-record on iOS.
SpeechAudioPlayer platformTalkPlayer() => AudioPlayersSpeech(
  sourceOf: switch (defaultTargetPlatform) {
    TargetPlatform.iOS || TargetPlatform.macOS || TargetPlatform.linux => fileSource,
    _ => bytesSource,
  },
  context: switch (defaultTargetPlatform) {
    TargetPlatform.android || TargetPlatform.iOS => talkAudioContext,
    _ => null,
  },
);

/// [headphones]: what is there now; without them the sound goes to the loudspeaker.
Future<AudioContext> talkAudioContext({
  Future<bool> Function() headphones = headphonesConnected,
}) async {
  final speaker = !await headphones();
  return AudioContext(
    android: AudioContextAndroid(
      audioFocus: AndroidAudioFocus.none,
      audioMode: AndroidAudioMode.inCommunication,
      isSpeakerphoneOn: speaker,
      usageType: AndroidUsageType.voiceCommunication,
      contentType: AndroidContentType.speech,
    ),
    iOS: AudioContextIOS(
      category: AVAudioSessionCategory.playAndRecord,
      options: const {AVAudioSessionOptions.defaultToSpeaker, AVAudioSessionOptions.allowBluetooth},
    ),
  );
}

final _random = Random.secure();

/// The extension of a piece's file, by its type (the platform's player reads it).
String audioExtension(String mediaType) => switch (mediaType) {
  'audio/mpeg' => 'mp3',
  'audio/ogg' => 'ogg',
  'audio/aac' => 'aac',
  'audio/flac' => 'flac',
  'audio/mp4' => 'm4a',
  _ => 'wav',
};

/// The piece in a file of its own under the temporary directory (a random name), deleted when
/// the piece is over. [directory]: a test's.
Future<({Source source, Future<void> Function()? release})> fileSource(
  SpeechAudio audio, {
  Directory? directory,
}) async {
  final base = directory ?? Directory('${(await getTemporaryDirectory()).path}/read-aloud');
  await base.create(recursive: true);
  final name = List.generate(16, (_) => _random.nextInt(256).toRadixString(16).padLeft(2, '0'));
  final file = File('${base.path}/${name.join()}.${audioExtension(audio.mediaType)}');
  await file.writeAsBytes(audio.bytes, flush: true);
  return (
    source: DeviceFileSource(file.path, mimeType: audio.mediaType),
    release: () async {
      if (await file.exists()) await file.delete();
    },
  );
}
