// A conversation by voice in the app's language (apps/app's voice-chat/words.ts): what is said
// aloud and listened for, and the sentences that say where the sound goes.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show ApprovalView;
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter/foundation.dart';

import '../app/i18n.dart';
import 'logic.dart';

/// A list of phrases a catalog gives as one string.
List<String> _phrases(String text, [List<String> always = const []]) => [
  for (final p in text.split(','))
    if (p.trim().isNotEmpty) p.trim(),
  ...always,
];

/// What is said to stop what runs by itself: the first of the catalog's stop phrases.
String stopWord() => _phrases(tr('talk.stopPhrases'), const ['stop']).first;

String _setting(String label, String? from, String? to) => from == null || to == null
    ? tr('talk.saySettingTo', {'label': label, 'to': to ?? from ?? ''})
    : tr('talk.saySetting', {'label': label, 'from': from, 'to': to});

String _serverTool(String tool, String? server) => server == null
    ? tr('talk.sayTool', {'tool': tool})
    : tr('talk.sayServerTool', {'tool': tool, 'server': server});

/// A call that waits for approval, as it is said.
String Function(ApprovalView call) describeCall() => describeVoiceCall(
  VoiceCallPhrases(
    skill: (name, server) => tr('talk.saySkill', {'name': name, 'server': server}),
    setting: _setting,
    action: (label) => tr('talk.sayAction', {'label': label}),
    address: (url) => tr('talk.sayAddress', {'url': url}),
    tool: _serverTool,
    more: tr('talk.sayMore'),
    on: tr('talk.sayOn'),
    off: tr('talk.sayOff'),
    tools: {
      'fs_write': (args) => switch (args['path']) {
        final path? => tr('talk.sayWrite', {'path': path}),
        null => null,
      },
      'fs_delete': (args) => switch (args['path']) {
        final path? => tr('talk.sayDelete', {'path': path}),
        null => null,
      },
    },
  ),
);

VoiceChatWords voiceWords() => VoiceChatWords(
  silence: tr('talk.saySilence'),
  maxDuration: tr('talk.sayTime'),
  stopped: tr('talk.sayStopped'),
  autopilotOff: tr('talk.sayAutopilotOff'),
  notReady: tr('talk.sayNotReady'),
  failed: tr('talk.sayFailed'),
  announce: (action) => tr('talk.sayAnnounce', {'action': action}),
  mayI: (action, code) => code == null || code.isEmpty
      ? tr('talk.sayMayI', {'action': action})
      : tr('talk.sayMayICode', {'action': action, 'code': code}),
  onScreen: tr('talk.sayOnScreen'),
  question: (question, options) => options.isEmpty
      ? question
      : tr('talk.sayQuestion', {'question': question, 'options': options.join(', ')}),
  chooseOption: (options) => tr('talk.sayChoose', {'options': options.join(', ')}),
  describe: describeCall(),
  // English too: the words most people say to a machine in any language.
  stopPhrases: _phrases(tr('talk.stopPhrases'), const ['stop']),
  autopilotOffPhrases: _phrases(tr('talk.askPhrases'), const ['autopilot off']),
);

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
