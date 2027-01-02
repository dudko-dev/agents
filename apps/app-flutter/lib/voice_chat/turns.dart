// Voice turn by turn in the shown chat (apps/app's voice-chat/TurnMode.tsx): the package's engine
// and widgets, with the app's microphone, speech to text, voice and consent. It runs with the
// conversation's limits, autopilot and strictness (Settings → Voice), whether a conversation is
// switched on or not.
//
// The rules it holds, each with a test (test/voice_turns_app_test.dart):
// - the microphone opens only after what the mode sends to was allowed: the sound's own
//   permission (a conversation's), then everything the chat's run sends to; a "no" switches the
//   mode off;
// - the mode ends when the sound would go to another provider, or something would be sent to
//   someone not allowed.

import 'dart:async';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/voice_screen.dart';
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';

import '../app/controls.dart';
import 'conversation.dart';
import 'logic.dart';
import 'microphone.dart';
import 'speaker_check.dart';
import 'words.dart';

/// What the mode hears and speaks with: the chain's.
typedef TurnsAudio = ({
  VoiceInput input,
  TranscribeAudio transcribe,
  SynthesizeSpeech? synthesize,
  SpeechAudioPlayer Function()? createPlayer,
  SpeakText? speak,
  String lang,
});

bool _onPhone() =>
    defaultTargetPlatform == TargetPlatform.android || defaultTargetPlatform == TargetPlatform.iOS;

/// What the app gives the mode; read at each use.
class TurnsHost {
  const TurnsHost({
    required this.settings,
    required this.save,
    required this.route,
    required this.nameOf,
    required this.approvalModeName,
    required this.soundKey,
    required this.askSound,
    required this.allowed,
    required this.allow,
    required this.audio,
    required this.onSettings,
  });

  final ConversationSettings Function() settings;
  final void Function(Map<String, Object?> changes) save;
  final ConversationRoute Function() route;
  final String Function(String provider) nameOf;
  final String Function() approvalModeName;

  /// What a permission for a provider's getting sound is kept under.
  final String Function(String provider) soundKey;

  /// May the sound go to [providers]? Asked once, before the first sound.
  final Future<bool> Function(String way, List<String> providers) askSound;

  /// Everything the mode sends text to was allowed already.
  final bool Function(String way) allowed;

  /// Ask what was not; false when the person said no.
  final Future<bool> Function(String way) allow;

  /// [reading]: whether the answer is being read now. [onProblem]: a call for speech failed, in
  /// the app's words; null: one worked again. [speaker]: where the readings' echo is checked.
  final TurnsAudio Function(
    bool Function() reading,
    void Function(String? words) onProblem,
    SpeakerCheck speaker,
  )
  audio;

  /// Settings → Voice: what recognises speech and reads the answers.
  final VoidCallback onSettings;
}

/// The mode of one chat: what `AgentChat(voiceTurns: ...)` draws, and what stands behind it.
class TurnMode extends ChangeNotifier implements AgentChatTurns {
  TurnMode({required this.chat, required this.host}) {
    screen.addListener(notifyListeners);
    problem.addListener(notifyListeners);
    chat.addListener(_chatChanged);
    refresh();
  }

  final AgentController chat;
  final TurnsHost host;
  final screen = VoiceTurnsController();

  /// A call for speech that failed, said over the message box while the mode goes on.
  final ValueNotifier<String?> problem = ValueNotifier(null);

  var _disposed = false;
  var _ready = false;
  Object? _shape;

  /// Who was allowed to get the sound of the mode going; null until then.
  List<String>? _sound;

  /// The mode holds the microphone, or is about to.
  bool get active => screen.state.value.status != VoiceTurnsStatus.off;

  /// Switch the mode off: the chat left, covered or hidden.
  void stop() => screen.stop();

  void _chatChanged() {
    if (chat.value.isReady != _ready) refresh();
  }

  /// Tell the widgets what the settings and the chat say now.
  void refresh() {
    if (_disposed) return;
    _endIfNotAllowed();
    _ready = chat.value.isReady;
    final talk = host.settings();
    final route = host.route();
    final chain = route.chain;
    final tts = chain.tts;
    final reads = tts != null && (tts.engine != 'device' || route.canSpeak);
    final engines = chain.stt != null && reads ? turnEngines(chain, host.nameOf) : null;
    final consentKey = chain.stt == null ? '' : soundTo(voiceWayChain, chain.stt).join();
    final warn = warnsAutopilot(
      setting: talk.autopilot,
      mode: talk.approvalMode,
      seen: talk.autopilotSeenVersion,
    );
    final mode = host.approvalModeName();
    // A browser that cannot read aloud has no such mode.
    final button = reads || chain.stt == null;
    // A new set of options draws the chat again: only when something of it changed.
    final shape = (
      engines?.recognition,
      engines?.voice,
      engines?.note,
      consentKey,
      talk.silenceMinutes,
      talk.maxMinutes,
      warn,
      mode,
      carries(talk.approvalMode),
      button,
      _ready,
      talk.turnsBargeIn,
    );
    if (shape == _shape) return;
    _shape = shape;
    screen.options = VoiceTurnsScreenOptions(
      create: engines == null ? null : _create,
      engines: engines,
      consentKey: consentKey,
      onSettings: host.onSettings,
      onSetUp: host.onSettings,
      limits: VoiceScreenLimits(
        silenceMinutes: talk.silenceMinutes,
        maxMinutes: talk.maxMinutes,
        inSettings: true,
      ),
      // Over a loudspeaker the assistant can hear itself: by voice only where the person said so.
      bargeIn: VoiceTurnsBargeIn.values.byName(talk.turnsBargeIn),
      warnAutopilot: warn,
      approvalModeName: mode,
      // A stricter mode of the chat keeps its cards: nothing runs by itself then.
      showAutopilot: carries(talk.approvalMode),
      showButton: button,
      disabled: !_ready,
    );
  }

  /// GUARD: another provider would get the sound than the one the mode was started with, or its
  /// permission was withdrawn, or the chat would send to someone not allowed (another model
  /// picked): the mode ends, and starting it again asks.
  void _endIfNotAllowed() {
    final sound = _sound;
    if (sound == null || !active) return;
    final now = soundTo(voiceWayChain, host.route().chain.stt);
    // Nobody for a moment (a provider's list being read again) is nobody else.
    final moved = now.isNotEmpty && !listEquals(sound, now);
    if (!moved &&
        host.allowed(voiceWayChain) &&
        notAgreed(sound, host.settings().consent, host.soundKey).isEmpty) {
      return;
    }
    stop();
  }

  VoiceTurns _create(VoiceTurnsChoice choice) {
    problem.value = null;
    _sound = null;
    final talk = host.settings();
    final autopilot = autopilotFor(
      setting: talk.autopilot,
      mode: talk.approvalMode,
      seen: talk.autopilotSeenVersion,
      accepted: choice.autopilot,
    );
    final warned = warnsAutopilot(
      setting: talk.autopilot,
      mode: talk.approvalMode,
      seen: talk.autopilotSeenVersion,
    );
    final sound = soundTo(voiceWayChain, host.route().chain.stt);
    VoiceTurns? made;
    // Whether what the microphone hears over a reading is zeroed. With "Always" it must hear:
    // not so on a phone, where the app knows whether headphones are there, and without them the
    // loudspeaker's voice is zeroed whatever was chosen. `auto` compares what it hears with the
    // reading, so it needs it as it is; the engine itself closes the microphone where there is
    // nothing to compare with.
    bool zeroed() => switch (choice.bargeIn) {
      VoiceTurnsBargeIn.off => true,
      VoiceTurnsBargeIn.auto => false,
      _ => _onPhone(),
    };
    final speaker = SpeakerCheck();
    final audio = host.audio(() => zeroed() && made?.value.status == VoiceTurnsStatus.reading, (
      words,
    ) {
      if (!_disposed) problem.value = words;
    }, speaker);
    final mic = _Agreed(audio.input, () => _agree(sound), () => made?.stop());
    final heard = audio.input.detector;
    final turns = made = VoiceTurns(
      chat: chat,
      input: VoiceInput(detector: mic, record: mic.record),
      transcribe: audio.transcribe,
      synthesize: audio.synthesize,
      createPlayer: audio.createPlayer,
      speak: audio.speak,
      lang: audio.lang,
      autopilot: autopilot,
      approvals: talk.strict ? VoiceTurnsApprovals.card : VoiceTurnsApprovals.voice,
      bargeIn: choice.bargeIn,
      // A phone's loudspeaker: where the reading cannot go through the one the system's echo
      // cancellation listens to, or was heard to come through it, nothing said over it is taken,
      // and the screen says so.
      bargeInBlocked: () =>
          _onPhone() &&
          choice.bargeIn != VoiceTurnsBargeIn.auto &&
          heard is ChainMicrophone &&
          !heard.echoStaysOut &&
          speaker.blocked,
      words: voiceWords(),
      silenceTimeoutMs: talk.silenceMinutes * 60000,
      maxDurationMs: talk.maxMinutes * 60000,
      send: choice.send,
    );
    speaker.addListener(turns.reviewBargeIn);
    // The warning is shown once: accepted, and the mode began.
    if (warned && autopilot) {
      void seen() {
        if (turns.value.status != VoiceTurnsStatus.listening) return;
        turns.removeListener(seen);
        host.save({'voiceChatAutopilotSeenVersion': autopilotWarningVersion});
      }

      turns.addListener(seen);
    }
    return turns;
  }

  /// Everything the mode sends to, allowed; true at once where nothing is to be asked, so that
  /// the microphone is asked for inside the tap.
  FutureOr<bool> _agree(List<String> sound) {
    final asks = notAgreed(sound, host.settings().consent, host.soundKey);
    if (asks.isEmpty && host.allowed(voiceWayChain)) {
      _sound = sound;
      return true;
    }
    return _ask(sound, asks);
  }

  Future<bool> _ask(List<String> sound, List<String> asks) async {
    if (asks.isNotEmpty) {
      if (!await host.askSound(voiceWayChain, asks) || _disposed) return false;
      host.save({
        'voiceChatConsent': {...host.settings().consent, ...asks.map(host.soundKey)}.toList(),
      });
    }
    if (!host.allowed(voiceWayChain) && !await host.allow(voiceWayChain)) return false;
    if (_disposed) return false;
    _sound = sound;
    return true;
  }

  @override
  AgentChatTurnsParts parts(
    BuildContext context, {
    required bool compact,
    required String chatId,
    bool composer = true,
  }) {
    final parts = screen.parts(context, compact: compact, chatId: chatId, composer: composer);
    final words = problem.value;
    if (words == null || !active) return parts;
    return AgentChatTurnsParts(
      active: parts.active,
      header: parts.header,
      clocked: parts.clocked,
      composer: parts.composer,
      reading: parts.reading,
      dock: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AppNote(words, key: const ValueKey('turns-problem')),
          ?parts.dock,
        ],
      ),
      extra: parts.extra,
    );
  }

  @override
  void dispose() {
    _disposed = true;
    chat.removeListener(_chatChanged);
    screen.removeListener(notifyListeners);
    screen.dispose();
    problem.dispose();
    super.dispose();
  }
}

/// The microphone, opened only once everything the mode sends to was allowed.
class _Agreed implements PausableVoiceDetector {
  _Agreed(VoiceInput input, this._agree, this._refused)
    : _mic = input.detector as PausableVoiceDetector,
      _record = input.record;
  final PausableVoiceDetector _mic;
  final Future<Recording> Function() _record;
  final FutureOr<bool> Function() _agree;

  /// The person said no: the mode switches off.
  final void Function() _refused;
  var _stopped = false;

  /// The microphone on its way, while the person is asked.
  Future<void>? _opening;

  /// A recording of the microphone: asked for right after [start], so it waits for it.
  Future<Recording> record() => switch (_opening) {
    final opening? => opening.then((_) => _record()),
    null => _record(),
  };

  @override
  FutureOr<void> start(
    void Function(VoiceFrame frame) onFrame,
    void Function(Object error) onError,
  ) {
    final agreed = _agree();
    if (agreed == true) return _mic.start(onFrame, onError);
    return _opening = _after(agreed, onFrame, onError);
  }

  Future<void> _after(
    FutureOr<bool> agreed,
    void Function(VoiceFrame frame) onFrame,
    void Function(Object error) onError,
  ) async {
    if (!await agreed) return _refused();
    // Switched off while the person was asked.
    if (!_stopped) await _mic.start(onFrame, onError);
    _opening = null;
  }

  @override
  void pause() => _mic.pause();

  @override
  Future<void> resume() => _mic.resume();

  @override
  void stop() {
    _stopped = true;
    _mic.stop();
  }
}
