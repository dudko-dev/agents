// Settings → Voice as the app draws it (`ui/settings/VoiceSection.tsx` over `CapabilityPicker`):
// speech to text - the provider that recognises, its model attached under it, what is sent and
// what it costs -, the Dictation switch and who recognises it, Voice messages, and Read aloud -
// the Listen switch and who reads (this device's voices, a provider's voice with its model and
// voice, or a voice model on this device). English as the app's `en.ts` (`voice.*`). "Recognised
// by" is `speech/stt_ui.dart`'s picker: the providers and the speech models on this device; "Read
// by" is `tts/tts_ui.dart`'s: the device's voices, the providers' and the voice models on this
// device. What the demo does not have is not drawn: the person's own servers' and cloned voices.
//
// Keys mirror the app's test ids: `stt`, `stt-model`, `stt-sends`, `stt-none`,
// `dictation-engine`, `browser-note`, `tts`, `tts-model`, `tts-voice`, `tts-sends`,
// `device-voice`.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show SpeechVoice, voiceFor, voicesOf;
import 'package:material_ui/material_ui.dart';

import '../search/device/device_ui.dart' show odTitle;
import '../settings/controls.dart';
import '../settings/look.dart';
import '../speech/stt_ui.dart';
import '../tts/tts_ui.dart';
import 'controls.dart';
import 'voice.dart';

const voiceTitle = 'Voice';
const voiceLead = 'Speak instead of typing, and listen to the answers.';
const sttTitle = 'Speech to text';
const sttNone = 'None of your providers turns speech into text here (Google and OpenAI do).';
String sttSends(String provider) =>
    'A recording goes to $provider with your key, only when you use the microphone. It is not '
    'kept on this device unless you send it as a voice message.';
const dictationLabel = 'Dictation: the microphone in the message box';
const engineLabel = 'Recognised by';
String engineProviderLabel(String provider) => '$provider, with your key';

/// No speech recognition of the platform here (Linux, a browser without one): dictation is
/// recorded and sent to the speech-to-text provider, or there is none.
const noRecognitionNote =
    'There is no speech recognition of its own here that the app can use: dictation records your '
    'voice and sends it to the speech-to-text provider above.';
const noDictationNote =
    'There is no speech recognition here that the app can use: connect a provider that turns '
    'speech into text (Google or OpenAI) for dictation.';
const messagesLabel = 'Voice messages';
String messagesNote(String provider) =>
    '$provider turns a voice message into text before the assistant reads it; the recording is '
    'kept with your files.';
const readTitle = 'Read aloud';
const readLabel = 'A Listen button on each answer';
const readByLabel = 'Read by';
const readDeviceLabel = "This device's voices (free)";
String readProviderLabel(String provider) => 'A voice of $provider';
String readSends(String provider) =>
    "The answer's text goes to $provider with your key each time you press Listen.";

/// Who recognises dictation on this platform, and where the voice goes - the app's
/// "The browser's own speech service" on the web; the device's own elsewhere.
typedef Recognition = ({String name, String note});

const browserRecognition = (
  name: "The browser's own speech service",
  note:
      "With the browser's service your voice goes to the browser's maker - Google in Chrome, "
      'Apple in Safari - not to a provider you connected.',
);
const deviceRecognition = (
  name: "This device's own speech service",
  note:
      "With the device's service your voice may go to the maker of its speech recognition - "
      'Google on Android, Apple on an iPhone, iPad or Mac, Microsoft on Windows - not to a '
      'provider you connected.',
);

/// The words about the device's voices: the browser's (the app's) or a device's.
class DeviceVoiceWords {
  const DeviceVoiceWords({
    required this.defaultVoice,
    required this.noVoice,
    required this.note,
    required this.cannotRead,
  });

  /// "Automatic: …" when no voice of the language is known.
  final String defaultVoice;

  /// The device has voices, none of the language.
  final String noVoice;

  /// Where the text goes with the device's voices.
  final String note;

  /// The device cannot read aloud at all: why, and what is left.
  final String cannotRead;
}

const browserVoiceWords = DeviceVoiceWords(
  defaultVoice: "the browser's default",
  noVoice: 'This browser has no voice for this language: answers are read with its default voice.',
  note:
      "Most of the browser's voices are on this device and work offline; an online one (marked) "
      "sends the text to the browser's maker.",
  cannotRead: "This browser cannot read aloud. Choose a provider's voice, or another browser.",
);
const deviceVoiceWords = DeviceVoiceWords(
  defaultVoice: "the device's default",
  noVoice: 'This device has no voice for this language: answers are read with its default voice.',
  note:
      "Most of this device's voices work offline; an online one (marked) sends the text to the "
      "voice's maker.",
  cannotRead: "This device cannot read aloud. Choose a provider's voice.",
);

/// Linux without speech-dispatcher's `spd-say`: no voice of the device the app can drive.
const linuxVoiceWords = DeviceVoiceWords(
  defaultVoice: "the device's default",
  noVoice: 'This device has no voice for this language: answers are read with its default voice.',
  note:
      "The device's voices are speech-dispatcher's (spd-say): they read on this device, and "
      'most work offline.',
  cannotRead:
      'This device has no voices the app can read with: install speech-dispatcher (spd-say) '
      "for them. Until then a provider's voice reads the answers.",
);

/// Settings → Voice.
class VoiceSection extends StatelessWidget {
  const VoiceSection({
    super.key,
    required this.connected,
    required this.nameOf,
    required this.sttProvider,
    required this.onSttProvider,
    required this.sttListing,
    required this.sttModel,
    required this.onSttModel,
    required this.dictation,
    required this.onDictation,
    required this.recognition,
    required this.dictationEngine,
    required this.onDictationEngine,
    required this.canRecord,
    required this.voiceMessages,
    required this.onVoiceMessages,
    required this.readAloud,
    required this.onReadAloud,
    required this.readEngine,
    required this.onReadEngine,
    required this.ttsProvider,
    required this.onTtsProvider,
    required this.ttsListing,
    required this.ttsModel,
    required this.onTtsModel,
    required this.ttsVoice,
    required this.onTtsVoice,
    required this.deviceVoices,
    required this.deviceWords,
    required this.deviceVoice,
    required this.onDeviceVoice,
    required this.locale,
    this.canProvide = true,
    this.deviceStt,
    this.deviceTts,
  });
  final List<String> connected;
  final String Function(String provider) nameOf;

  /// The provider that turns speech into text (the person's, or the app's pick); none.
  final String? sttProvider;
  final ValueChanged<String> onSttProvider;
  final List<ModelInfo>? sttListing;
  final String sttModel;
  final ValueChanged<String> onSttModel;
  final bool dictation;
  final ValueChanged<bool> onDictation;

  /// The platform's own recognition; null where there is none (Linux).
  final Recognition? recognition;

  /// Who recognises dictation: 'provider' or 'platform' (what is in use: the setting where both
  /// are here, the one there is otherwise).
  final String dictationEngine;
  final ValueChanged<String> onDictationEngine;

  /// This build can record the voice (a provider then recognises it).
  final bool canRecord;
  final bool voiceMessages;
  final ValueChanged<bool> onVoiceMessages;
  final bool readAloud;
  final ValueChanged<bool> onReadAloud;

  /// 'device' | 'provider'.
  final String readEngine;
  final ValueChanged<String> onReadEngine;

  /// The provider whose voice reads (the person's, or the app's pick); none.
  final String? ttsProvider;
  final ValueChanged<String> onTtsProvider;
  final List<ModelInfo>? ttsListing;
  final String ttsModel;
  final ValueChanged<String> onTtsModel;
  final String ttsVoice;
  final ValueChanged<String> onTtsVoice;

  /// The device's voices; null: no device voice the app can drive here ([deviceWords]'
  /// `cannotRead` says why).
  final List<SpeechVoice>? deviceVoices;
  final DeviceVoiceWords deviceWords;
  final String deviceVoice;
  final ValueChanged<String> onDeviceVoice;

  /// The interface's language (the voices offered are of it).
  final String locale;

  /// Whether a provider's voice can be played here (a player was given).
  final bool canProvide;

  /// Speech to text on this device: absent where this build runs no model on the device.
  final DeviceSttOptions? deviceStt;

  /// Reading aloud on this device: absent where this build runs no model on the device (or has
  /// no player for its audio).
  final DeviceTtsOptions? deviceTts;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final sttAble = connected.where(canTranscribe).toList();
    final ttsAble = canProvide ? connected.where(canSpeak).toList() : const <String>[];
    final small = look.text(size: 14, color: look.muted).copyWith(height: 1.55);
    Widget label(String text) =>
        Text(text, style: look.text(weight: const FontWeight(550)).copyWith(height: 1.55));
    // `.subsection-title`: 16 px, 650, 8 px over it (on top of the section's 12).
    // `.subsection-title`: an h3 with margin-top 8px; its bottom keeps the browser's 1em.
    Widget subtitle(String text) => Padding(
      padding: const EdgeInsets.only(top: 8, bottom: 16),
      child: Semantics(
        header: true,
        child: Text(text, style: look.text(size: 16, weight: const FontWeight(650))),
      ),
    );
    // `.across__row`: the name (650) and its switch, 44 high.
    Widget across(String name, bool value, ValueChanged<bool> onChanged, Key key) =>
        GestureDetector(
          key: key,
          behavior: HitTestBehavior.opaque,
          onTap: () => onChanged(!value),
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 44),
            child: Row(
              children: [
                Expanded(
                  child: Text(name, style: look.text(weight: const FontWeight(650))),
                ),
                const SizedBox(width: 12),
                AppSwitch(value: value, onChanged: onChanged, semanticLabel: name),
              ],
            ),
          ),
        );
    // `.field`: its label over the control, 6 px between.
    Widget field(String text, Widget child) => Gapped(gap: 6, children: [label(text), child]);
    // `.capick__attached`: under the provider, a line of the strong border at its start.
    Widget attached(List<Widget> children) => Container(
      margin: const EdgeInsetsDirectional.only(start: 12),
      padding: const EdgeInsetsDirectional.only(start: 12),
      decoration: BoxDecoration(
        border: BorderDirectional(start: BorderSide(color: look.borderStrong, width: 2)),
      ),
      child: Gapped(gap: 8, children: children),
    );
    // The app's `ModelSelect`: "Automatic: <the app's pick>" and every model of the kind.
    Widget? modelSelect(
      VoiceKind kind,
      String provider,
      List<ModelInfo>? listing,
      String model,
      String text,
      ValueChanged<String> onModel,
      String key,
    ) {
      final listed = listing ?? const <ModelInfo>[];
      final pick = pickVoiceModel(kind, provider, listed, model.isEmpty ? null : model);
      final auto = pickVoiceModel(kind, provider, listed);
      if (pick == null || auto == null) return null;
      return field(
        text,
        SelectBox<String>(
          key: ValueKey(key),
          app: true,
          value: pick.chosen ? pick.model.id : '',
          semanticLabel: text,
          options: [
            SelectOption('', 'Automatic: ${auto.model.label}'),
            for (final m in voiceModels(kind, provider, listed))
              SelectOption(m.id, m.label == m.id ? m.id : '${m.label} · ${m.id}'),
          ],
          onChanged: onModel,
        ),
      );
    }

    final stt = sttProvider;
    final sttName = stt == null ? '' : nameOf(stt);
    final sttCost = stt == null ? null : providerTranscription[stt]?.cost;
    final sttModelSelect = stt == null
        ? null
        : modelSelect(
            'transcription',
            stt,
            sttListing,
            sttModel,
            'Speech-to-text model',
            onSttModel,
            'stt-model',
          );

    // On this device: the speech model chosen (nothing sent).
    final onDevice = deviceStt?.onDevice ?? false;
    final hasStt = stt != null || onDevice;
    // Dictation by the provider (or the model on this device): recorded here, recognised there.
    final byProvider = hasStt && canRecord;
    final engineInUse = recognition == null
        ? 'provider'
        : !byProvider
        ? 'platform'
        : dictationEngine;

    final tts = ttsProvider;
    final voices = deviceVoices;
    final usesProvider = readEngine == 'provider' && tts != null;
    final readValue = usesProvider ? tts : (voices == null ? '' : 'device');
    final ttsName = tts == null ? '' : nameOf(tts);
    final ttsDef = tts == null ? null : providerSpeech[tts];

    List<Widget> deviceParts(List<SpeechVoice> voices) {
      final ofLanguage = voicesOf(voices, locale);
      final auto = voiceFor(voices, locale);
      final chosen = voices.any((v) => v.id == deviceVoice) ? deviceVoice : '';
      return [
        attached([
          field(
            'Voice',
            SelectBox<String>(
              key: const ValueKey('device-voice'),
              app: true,
              value: chosen,
              semanticLabel: 'Voice',
              options: [
                SelectOption('', 'Automatic: ${auto?.name ?? deviceWords.defaultVoice}'),
                for (final v in ofLanguage)
                  SelectOption(v.id, v.localService == false ? '${v.name} · online' : v.name),
              ],
              onChanged: onDeviceVoice,
            ),
          ),
        ]),
        if (voices.isNotEmpty && ofLanguage.isEmpty) AppNote(deviceWords.noVoice),
        Text(deviceWords.note, key: const ValueKey('device-voice-note'), style: small),
      ];
    }

    return KeyedSubtree(
      key: const ValueKey('voice'),
      child: AppSection(
        title: voiceTitle,
        children: [
          const Lead(voiceLead, size: 16),
          subtitle(sttTitle),
          Gapped(
            gap: 12,
            children: [
              if (sttAble.isEmpty && deviceStt == null)
                const AppNote(sttNone, key: ValueKey('stt-none'))
              else
                SttPicker(
                  label: engineLabel,
                  able: sttAble,
                  nameOf: nameOf,
                  provider: stt,
                  onProvider: onSttProvider,
                  device: deviceStt,
                  locale: locale,
                  providerParts: [
                    if (stt != null) ...[
                      ?sttModelSelect,
                      AppNote(sttSends(sttName), key: const ValueKey('stt-sends')),
                      if (sttCost != null) Text(sttCost, style: small),
                    ],
                  ],
                ),
              across(dictationLabel, dictation, onDictation, const ValueKey('dictation')),
              if (dictation && (byProvider || recognition != null))
                Semantics(
                  key: const ValueKey('dictation-engine'),
                  container: true,
                  label: engineLabel,
                  child: Gapped(
                    gap: 0,
                    children: [
                      label(engineLabel),
                      Wrap(
                        spacing: 20,
                        children: [
                          if (byProvider)
                            _Choice(
                              key: const ValueKey('dictation-provider'),
                              label: onDevice ? odTitle : engineProviderLabel(sttName),
                              selected: engineInUse == 'provider',
                              onSelect: () => onDictationEngine('provider'),
                            ),
                          if (recognition != null)
                            _Choice(
                              key: const ValueKey('dictation-platform'),
                              label: recognition!.name,
                              selected: engineInUse == 'platform',
                              onSelect: () => onDictationEngine('platform'),
                            ),
                        ],
                      ),
                      if (recognition != null)
                        Text(recognition!.note, key: const ValueKey('browser-note'), style: small)
                      else
                        Text(
                          noRecognitionNote,
                          key: const ValueKey('no-recognition'),
                          style: small,
                        ),
                    ],
                  ),
                ),
              if (dictation && !byProvider && recognition == null)
                AppNote(noDictationNote, key: const ValueKey('no-dictation')),
              if (hasStt) ...[
                across(
                  messagesLabel,
                  voiceMessages,
                  onVoiceMessages,
                  const ValueKey('voice-messages'),
                ),
                Text(onDevice ? odMessagesNote : messagesNote(sttName), style: small),
              ],
            ],
          ),
          subtitle(readTitle),
          Gapped(
            gap: 12,
            children: [
              across(readLabel, readAloud, onReadAloud, const ValueKey('read-aloud')),
              if (readAloud)
                Gapped(
                  gap: 8,
                  children: [
                    if (voices != null || ttsAble.isNotEmpty || deviceTts != null)
                      ReadByPicker(
                        label: readByLabel,
                        options: [
                          if (voices != null) const SelectOption('device', readDeviceLabel),
                          for (final id in ttsAble) SelectOption(id, readProviderLabel(nameOf(id))),
                        ],
                        value: readValue,
                        onChoose: (v) {
                          if (v == 'device') {
                            onReadEngine('device');
                          } else {
                            onTtsProvider(v);
                            onReadEngine('provider');
                          }
                        },
                        partsOf: (_) => [
                          if (!usesProvider && voices != null) ...deviceParts(voices),
                          if (usesProvider) ...[
                            ?modelSelect(
                              'speech',
                              tts,
                              ttsListing,
                              ttsModel,
                              'Text-to-speech model',
                              onTtsModel,
                              'tts-model',
                            ),
                            field(
                              'Voice',
                              SelectBox<String>(
                                key: const ValueKey('tts-voice'),
                                app: true,
                                value: providerVoice(tts, ttsVoice.isEmpty ? null : ttsVoice),
                                semanticLabel: 'Voice',
                                options: [
                                  for (final v in ttsDef?.voices ?? const <String>[])
                                    SelectOption(v, v),
                                ],
                                onChanged: onTtsVoice,
                              ),
                            ),
                            AppNote(readSends(ttsName), key: const ValueKey('tts-sends')),
                            if (ttsDef != null) Text(ttsDef.cost, style: small),
                          ],
                        ],
                        device: deviceTts,
                      ),
                    if (voices == null)
                      AppNote(deviceWords.cannotRead, key: const ValueKey('cannot-read')),
                  ],
                ),
            ],
          ),
        ],
      ),
    );
  }
}

/// `.choice__option`: a radio and its words, 44 high.
class _Choice extends StatelessWidget {
  const _Choice({super.key, required this.label, required this.selected, required this.onSelect});
  final String label;
  final bool selected;
  final VoidCallback onSelect;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Semantics(
      inMutuallyExclusiveGroup: true,
      checked: selected,
      button: true,
      label: label,
      excludeSemantics: true,
      child: GestureDetector(
        onTap: onSelect,
        behavior: HitTestBehavior.opaque,
        child: MouseRegion(
          cursor: SystemMouseCursors.click,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 44),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                AppRadio(on: selected),
                const SizedBox(width: 10),
                Flexible(child: Text(label, style: look.text())),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
