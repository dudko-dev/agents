// How a conversation hears and speaks on this platform (apps/app's voice-chat/session.ts): the
// streamed way with Google's Live API, or speech-to-text, the chat's agent and a voice. A key is
// read at each call and never put in an event or a message.

import 'package:dudko_agent_flutter/voice_session.dart';

import '../app/i18n.dart';
import 'microphone.dart';
import 'speaker_check.dart';

/// The streamed way. [apiKey]: the Google key, from the vault, at each connection.
VoiceChatTransport liveTransport({
  required Future<String?> Function() apiKey,
  required String lang,
  String? Function()? langNow,
  required String providerName,
  required GeminiLiveAudio Function() audio,
}) => VoiceChatGeminiLive(
  credentials: () async {
    final key = await apiKey();
    if (key == null || key.isEmpty) {
      throw GeminiLiveError(tr('talk.errorKey', {'provider': providerName}));
    }
    return GeminiLiveCredential.apiKey(key);
  },
  lang: lang,
  langNow: langNow,
  createAudio: audio,
);

/// What voice turn by turn hears with: the chain's microphone, which lets go while the agent
/// works. [reading]: whether the answer is being read now. [speaker]: where its echo is checked.
VoiceInput turnsInput({
  required GeminiLiveAudio Function() audio,
  required bool Function() reading,
  SpeakerCheck? speaker,
}) {
  final microphone = ChainMicrophone(audio: audio, agentSpeaks: reading, speaker: speaker);
  return VoiceInput(detector: microphone, record: microphone.record);
}

/// The chain: the person's words written down ([transcribe]), answered by the chat, and read by a
/// provider's voice ([synthesize] with [createPlayer]) or by the device's ([speak]).
VoiceChatTransport chainTransport({
  required TranscribeAudio transcribe,
  SynthesizeSpeech? synthesize,
  SpeechAudioPlayer Function()? createPlayer,
  SpeakText? speak,
  required String lang,
  required bool Function() agentSpeaks,
  required GeminiLiveAudio Function() audio,
  SpeakerCheck? speaker,
}) {
  return VoiceChatChain(
    inputs: [turnsInput(audio: audio, reading: agentSpeaks, speaker: speaker)],
    transcribe: transcribe,
    synthesize: synthesize,
    createPlayer: createPlayer,
    speak: speak,
    lang: lang,
  );
}
