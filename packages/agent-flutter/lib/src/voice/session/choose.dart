// Which ways of a voice conversation a host can offer, from what it has: a port of agent-web-ui's
// `voice/choose.ts`.

enum VoiceWay {
  /// Google's realtime model hears and speaks (`GeminiLiveTransport`).
  geminiLive,

  /// Speech-to-text, the chat's agent, text-to-speech (`ChainedTransport`).
  chain,
}

class VoiceWayChoice {
  const VoiceWayChoice(this.way, {this.pricePerMinute});
  final VoiceWay way;
  final num? pricePerMinute;
}

class VoiceWays {
  const VoiceWays(this.ways);

  /// The ways that can work, the default first. Empty: no voice conversation.
  final List<VoiceWayChoice> ways;

  /// Gemini Live when there is a Google key, else the chain.
  VoiceWay? get defaultWay => ways.isEmpty ? null : ways.first.way;
}

/// [googleKey]: a Google API key (or a way to get its tokens). [textToSpeech]: a provider's voice
/// or the device's. [pricePerMinute]: what a minute costs each way, in the host's own money.
VoiceWays voiceWays({
  bool googleKey = false,
  bool speechToText = false,
  bool textToSpeech = false,
  Map<VoiceWay, num> pricePerMinute = const {},
}) => VoiceWays([
  for (final way in [
    if (googleKey) VoiceWay.geminiLive,
    if (speechToText && textToSpeech) VoiceWay.chain,
  ])
    VoiceWayChoice(way, pricePerMinute: pricePerMinute[way]),
]);
