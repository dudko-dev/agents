// What of a conversation by voice is the app's to decide, with no sound and no widgets
// (apps/app's voice-chat/logic.ts): the ways that can work, who gets the sound, what it costs,
// whether autopilot applies, and the language it is spoken in.

import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart' show AbortSignal, ClosedQuestion, DecisionOption;
import 'package:dudko_agent_flutter/voice_session.dart';

/// Speech to text of the chain way: a provider's, or (null) a model on this device.
typedef Hearing = ({String? provider, bool own});

/// Who reads the answers aloud on the chain way: the device's voices, a provider's voice, or a
/// voice model on this device.
typedef Reading = ({String engine, String? provider, bool own});

/// What the recognition-and-read-aloud way runs on: the speech to text and the read aloud chosen
/// in Settings → Voice, whether or not the chat's own microphone and Listen buttons are on.
typedef ChainRoute = ({Hearing? stt, Reading? tts});

/// A minute's price, about (USD); [under]: only that it is less.
typedef MinutePrice = ({String price, bool under});

/// What a minute costs at cloud providers, about (their public prices).
const voicePriceLive = r'$0.012';
const voicePriceChain = r'$0.02–0.03';
const voicePriceReading = r'$0.015–0.03';

/// Speech to text alone. None where the price is that of whichever model was chosen.
const _hearingPrices = <String, MinutePrice>{
  'openai': (price: r'$0.0045', under: false),
  'cloudflare-gateway': (price: r'$0.0005', under: false),
  'google': (price: r'$0.01', under: true),
};

/// The values the two limits are chosen from, in minutes.
const voiceSilenceChoices = [1, 2, 3, 5, 10];
const voiceLengthChoices = [5, 10, 15, 30, 60];

/// The longest name of the assistant kept.
const voiceNameChars = 40;

/// The ways as Settings keeps them.
const voiceWayLive = 'gemini-live';
const voiceWayChain = 'chain';

/// The ways that can work here, the default first: streaming with a Google key, else the chain.
/// [canSpeak]: the device has voices of its own.
List<String> waysFor({required bool googleKey, required ChainRoute chain, required bool canSpeak}) {
  final tts = chain.tts;
  return [
    for (final choice in voiceWays(
      googleKey: googleKey,
      speechToText: chain.stt != null,
      textToSpeech: tts != null && (tts.engine != 'device' || canSpeak),
    ).ways)
      choice.way == VoiceWay.geminiLive ? voiceWayLive : voiceWayChain,
  ];
}

/// The person's choice while it can work, else the default.
String? wayOf(String chosen, List<String> ways) =>
    ways.contains(chosen) ? chosen : ways.firstOrNull;

/// The providers that get the sound of the microphone held this way; none: it stays here.
List<String> soundTo(String way, Hearing? stt) =>
    way == voiceWayLive ? const ['google'] : [?stt?.provider];

/// Which of them the person has not agreed to yet. [keyOf]: what a permission for one is kept
/// under, so that a server's holds for its address only.
List<String> notAgreed(List<String> to, List<String> agreed, String Function(String) keyOf) => [
  for (final provider in to)
    if (!agreed.contains(keyOf(provider))) provider,
];

/// The price a way is shown with, of what it really uses: none where neither side is a provider
/// that bills (the device's voices, a model on this device, your own server).
MinutePrice? priceOf(String way, ChainRoute chain) {
  if (way == voiceWayLive) return (price: voicePriceLive, under: false);
  final stt = chain.stt;
  final tts = chain.tts;
  final hearing = stt != null && !stt.own ? stt.provider : null;
  final reading = tts != null && tts.engine == 'provider' && !tts.own;
  if (hearing != null) {
    return reading ? (price: voicePriceChain, under: false) : _hearingPrices[hearing];
  }
  return reading ? (price: voicePriceReading, under: false) : null;
}

/// The chat modes a conversation may run actions in by itself; a stricter one is kept.
bool carries(String mode) => mode == 'autopilot' || mode == 'ask-writes';

/// The version of the warning's words (the web app's `AUTOPILOT_WARNING`): one accepted in an
/// earlier form is shown once more.
const autopilotWarningVersion = 2;

/// Whether the start dialog warns that autopilot will be on: the setting is on, the chat asks
/// about changes, and this form of the warning was not accepted before ([seen]: the version
/// accepted, 0 none).
bool warnsAutopilot({required bool setting, required String mode, required int seen}) =>
    setting && mode == 'ask-writes' && seen < autopilotWarningVersion;

/// The autopilot a conversation starts with. On only with the setting on and the person's word for
/// it: the chat is on autopilot already, the warning shown now was accepted ([accepted], the
/// dialog's choice), or one before it was.
bool autopilotFor({
  required bool setting,
  required String mode,
  required int seen,
  required bool accepted,
}) {
  if (!setting || !carries(mode)) return false;
  return warnsAutopilot(setting: setting, mode: mode, seen: seen) ? accepted : true;
}

/// Where each of the app's languages is spoken, for a device that names no region of it.
const _regions = {
  'en': 'en-US', 'be': 'be-BY', 'bg': 'bg-BG', 'ca': 'ca-ES', 'cs': 'cs-CZ', 'da': 'da-DK', //
  'de': 'de-DE', 'el': 'el-GR', 'es-419': 'es-US', 'es': 'es-ES', 'fi': 'fi-FI', 'fr-CA': 'fr-CA',
  'fr': 'fr-FR', 'gn': 'gn-PY', 'hr': 'hr-HR', 'ht': 'ht-HT', 'hu': 'hu-HU', 'it': 'it-IT',
  'nb': 'nb-NO', 'nl': 'nl-NL', 'pl': 'pl-PL', 'pt-BR': 'pt-BR', 'pt': 'pt-PT', 'qu': 'qu-PE',
  'ro': 'ro-RO', 'ru': 'ru-RU', 'sk': 'sk-SK', 'sq': 'sq-AL', 'sr-Latn': 'sr-RS',
  'sr': 'sr-RS', 'sv': 'sv-SE', 'tr': 'tr-TR', 'uk': 'uk-UA',
};

/// The codes Google's Live API lists for its speech; another one it may refuse.
const _liveLanguages = {
  'de-DE', 'en-AU', 'en-GB', 'en-IN', 'en-US', 'es-ES', 'es-US', 'fr-CA', 'fr-FR', 'it-IT', //
  'nl-NL', 'pl-PL', 'pt-BR', 'ru-RU', 'tr-TR',
};

final _withRegion = RegExp(r'^[a-z]{2,3}-[A-Z]{2}$');

/// The person's language with a region (BCP-47): the device's own region of it where it has one.
String speechLang(String locale, List<String> deviceLocales, String way) {
  final base = locale.split('-').first;
  final same = [
    for (final l in deviceLocales)
      if (_withRegion.hasMatch(l) && l.split('-').first == base) l,
  ];
  final home = _regions[locale] ?? _regions[base] ?? 'en-US';
  if (way == voiceWayChain) return same.firstOrNull ?? home;
  return same.where(_liveLanguages.contains).firstOrNull ??
      (_liveLanguages.contains(home) ? home : 'en-US');
}

/// The languages a chat can be given (`chat_language`): the app's speech regions and Google's.
final chatLanguages = {..._regions.values, ..._liveLanguages}.toList()..sort();

/// What a live model is sent for a chat's language: one of Google's list, American else.
String liveLang(String lang) {
  if (_liveLanguages.contains(lang)) return lang;
  final base = lang.split('-').first;
  return _liveLanguages.where((l) => l.split('-').first == base).firstOrNull ?? 'en-US';
}

/// Whether the sound goes to a cloud, so that a conversation needs a connection.
bool needsNetwork(String way, Hearing? stt) =>
    way == voiceWayLive || (stt != null && stt.provider != null && !stt.own);

/// Google closes the connection of a key it refuses, saying why.
bool refusedKey(Object? error) =>
    error is GeminiLiveError &&
    RegExp(
      r'api[ _-]?key|unauthenticated|permission[ _-]?denied|credential|\b40[13]\b',
      caseSensitive: false,
    ).hasMatch(error.message);

/// The reader of a spoken answer to a request for approval: a quick model, asked about the reply
/// ALONE - what the request is about (a file's text, a page) is no part of what it judges.
ReadApprovalReply replyReaderOf(
  Future<String?> Function(ClosedQuestion question, {AbortSignal? signal}) decide,
) => ({required question, required reply, required signal}) async {
  final verdict = await decide(
    ClosedQuestion(
      question:
          'A voice assistant asked the person to allow an action, and this is what was said '
          'next. Does it allow it?',
      options: const [
        DecisionOption(id: 'allow', description: 'It plainly allows the action.'),
        DecisionOption(id: 'deny', description: 'It refuses, or asks to stop or to wait.'),
        DecisionOption(
          id: 'unclear',
          description:
              'Anything else: another request, a question, talk among people, or it cannot be told.',
        ),
      ],
      context: 'The words (JSON): ${jsonEncode(reply)}',
    ),
    signal: signal,
  );
  return switch (verdict) {
    'allow' => VoiceApprovalVerdict.allow,
    'deny' => VoiceApprovalVerdict.deny,
    _ => VoiceApprovalVerdict.unclear,
  };
};
