// The web's read aloud: the package's `speechSynthesis` engine, the browser's <audio> through
// audioplayers (the bytes as a blob).

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart'
    show DeviceSpeechEngine, SpeechAudioPlayer, browserSpeechEngine;

import 'audio_player.dart';

/// The device's voices; null where there are none the app can drive.
DeviceSpeechEngine? platformSpeechEngine() => browserSpeechEngine();

/// A player of a provider's voice, one per reading.
SpeechAudioPlayer platformAudioPlayer() => AudioPlayersSpeech();

/// The player of a provider's voice in a conversation: the browser mixes it with the microphone.
SpeechAudioPlayer platformTalkPlayer() => AudioPlayersSpeech();
