// A conversation by voice in the app's language (apps/app's voice-chat/words.ts): what is said
// aloud and listened for, and the sentences that say where the sound goes.

import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter/foundation.dart';

import '../app/i18n.dart';
import 'logic.dart';

/// The words of a conversation by voice in the app's language: the ui library's catalog.
VoiceChatWords voiceWords() => voiceWordsFromCatalog(voiceCatalog());

/// What is said to stop what runs by itself: the first of the language's stop phrases.
String stopWord() => voiceWords().stopPhrases.first;

/// The name a way is chosen by.
String wayTitle(String way) => tr(way == voiceWayLive ? 'talk.wayLive' : 'talk.wayChain');

/// A way's price, as the start dialog and the settings say it.
String priceText(MinutePrice price) =>
    tr(price.under ? 'talk.priceUnder' : 'talk.price', {'price': price.price});

/// Where the microphone's sound goes when it is held this way. [nameOf]: a provider's name.
String soundSentence(String way, ChainRoute chain, String Function(String provider) nameOf) {
  if (way == voiceWayLive) return tr('talk.soundLive');
  final stt = chain.stt;
  final provider = stt?.provider;
  if (stt == null || provider == null) return tr('talk.soundHere');
  if (provider == 'cloudflare-gateway') return tr('talk.soundGateway');
  final own = stt.own;
  return tr(own ? 'talk.soundServer' : 'talk.soundSent', {'provider': nameOf(provider)});
}

/// Who reads the answers aloud; nothing for the streamed way, whose sentence says it.
String readSentence(String way, ChainRoute chain, String Function(String provider) nameOf) {
  final tts = chain.tts;
  if (way == voiceWayLive || tts == null) return '';
  if (tts.engine == 'provider') return tr('talk.readBy', {'provider': nameOf(tts.provider!)});
  if (tts.engine != 'device') return tr('talk.readHere');
  // The browser's voices on the web, the device's own anywhere else.
  if (kIsWeb) return tr('talk.readBrowser');
  return tr('fl.talk.readDevice');
}

/// The chat's sentences that speak of a browser, as an app on a device says them; none on the web.
/// [halfDuplex]: the microphone hears nothing while the agent speaks, so talking cannot interrupt.
Map<String, Object> voiceLabelOverrides({required bool halfDuplex}) {
  if (kIsWeb) return const {};
  return {
    'micDenied': tr('fl.talk.micDenied'),
    'voice.hintOpening': tr('fl.talk.hintOpening'),
    if (halfDuplex) 'voice.hintSpeaking': tr('fl.talk.hintSpeaking'),
  };
}
