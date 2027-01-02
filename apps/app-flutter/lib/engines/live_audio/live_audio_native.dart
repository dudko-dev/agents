// The microphone and the loudspeaker of a voice conversation off the web (`live_audio.dart`).
//
// NOT VERIFIED WITH A REAL MICROPHONE: what ran where is in the app's README, "Voice conversation".

import 'package:dudko_agent_flutter/voice_session.dart' show GeminiLiveAudio;
import 'package:flutter/foundation.dart';

import 'device_audio.dart';
import 'microphone_record.dart';
import 'lead_player.dart';
import 'pcm_player.dart';
import 'pcm_player_android.dart';
import 'pcm_player_apple.dart';
import 'pcm_player_windows.dart';
import 'pulse.dart';

/// The sound of one voice session (`GeminiLiveTransport.createAudio`).
GeminiLiveAudio platformLiveAudio() => DeviceLiveAudio(
  microphone: defaultTargetPlatform == TargetPlatform.linux
      ? PulseMicrophone()
      : RecordMicrophone(),
  player: LeadPlayer(platformPcmPlayer()),
);

/// The person can speak over the agent: false where nothing cancels its echo.
bool liveAudioBargeIn(GeminiLiveAudio audio) => audio is! DeviceLiveAudio || audio.bargeIn;

/// The sound of the sound check: the conversation's microphone, with its voice processing asked
/// for or not.
GeminiLiveAudio platformSoundCheckAudio({required bool processing}) => DeviceLiveAudio(
  microphone: RecordMicrophone(processing: processing),
  player: LeadPlayer(platformPcmPlayer()),
);

/// The loudspeaker a conversation's readings go through on a phone (`DemoDeps.talkOutput`): the
/// live conversation's, which the system's echo cancellation takes out of the microphone. Null
/// elsewhere.
PcmPlayer Function()? platformTalkOutput() => switch (defaultTargetPlatform) {
  TargetPlatform.android || TargetPlatform.iOS => platformPcmPlayer,
  _ => null,
};

PcmPlayer platformPcmPlayer() => switch (defaultTargetPlatform) {
  TargetPlatform.android => aaudioPlayer(),
  TargetPlatform.iOS || TargetPlatform.macOS => AudioQueuePlayer(),
  TargetPlatform.windows => WaveOutPlayer(),
  TargetPlatform.linux => PulsePlayer(),
  final other => throw UnsupportedError('No voice conversation on $other'),
};
