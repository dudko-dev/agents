// Voice turn by turn for `AgentChat(voiceTurns: ...)` (agent-web-react's `use-voice-turns.tsx`):
// the waveform button, the message box as the mode's face, the header's indicator, the marks of a
// reading in the transcript, and the dialogs. Driven by a `VoiceTurns` the host makes: no audio
// and no agent here.

import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/scheduler.dart';
import 'package:material_ui/material_ui.dart';

import '../../l10n/labels.dart';
import '../../theme/theme.dart';
import '../../widgets/parts.dart';
import '../../widgets/voice_slot.dart';
import '../session/turns.dart';
import '../session/view.dart';
import 'dialog.dart';
import 'header.dart';
import 'turns_dialogs.dart';
import 'turns_face.dart';
import 'turns_options.dart';

enum _Dialog { start, setUp }

/// Voice turn by turn as the chat draws it. The agreement to the start dialog is asked once per
/// chat (and again for another [VoiceTurnsScreenOptions.consentKey]).
class VoiceTurnsController extends ChangeNotifier implements AgentChatTurns {
  VoiceTurnsController({VoiceTurnsScreenOptions options = const VoiceTurnsScreenOptions()})
    : _options = options;

  VoiceTurnsScreenOptions get options => _options;
  VoiceTurnsScreenOptions _options;
  set options(VoiceTurnsScreenOptions value) {
    if (identical(value, _options)) return;
    _options = value;
    notifyListeners();
  }

  VoiceTurns? _session;
  final _state = ValueNotifier(const VoiceTurnsSnapshot());

  /// The mode now: what the engine says, off without one.
  ValueListenable<VoiceTurnsSnapshot> get state => _state;

  var _chatId = '';
  // What each chat was asked and answered: the dialog comes once per chat.
  final _consents = <String, ({bool autopilot, bool warned})>{};
  Future<bool> Function(String words)? _sender;
  // The person closed the line that says why it switched off.
  var _dismissed = false;
  var _wasOn = false;
  Route<void>? _dialog;
  _Dialog? _asked;
  var _disposed = false;
  Object? _drawn;

  // The chat's place in the tree: what is drawn over it takes its scopes from there.
  BuildContext? _host;

  bool get _on => _state.value.status != VoiceTurnsStatus.off;

  String get _agreement => '$_chatId\n${_options.consentKey ?? ''}';

  /// What the message box's button does, for a host's own: switch the mode off, or on - at once
  /// where nothing is to be asked, else by a dialog. Call it inside a tap. Gives back the words
  /// heard and not sent.
  String toggle() {
    final running = _session;
    if (running != null && running.value.status != VoiceTurnsStatus.off) return running.stop();
    if (_disposed || _options.disabled) return '';
    if (_options.create == null) {
      _open(_Dialog.setUp);
      return '';
    }
    final consent = _consents[_agreement];
    if ((consent == null && _options.confirm) ||
        (_options.warnAutopilot && !(consent?.warned ?? false))) {
      _open(_Dialog.start);
    } else {
      _begin((consent?.autopilot ?? false) && _options.warnAutopilot);
    }
    return '';
  }

  /// Switch the mode off; gives back the words heard and not sent.
  String stop() => _session?.stop() ?? '';

  void _begin(bool autopilot) {
    final create = _options.create;
    if (create == null) return _open(_Dialog.setUp);
    _drop();
    final next = create(
      VoiceTurnsChoice(
        autopilot: autopilot,
        bargeIn: _options.bargeIn,
        send: _sender == null ? null : (words) => _sender?.call(words) ?? Future.value(false),
      ),
    );
    _session = next..addListener(_changed);
    _dismissed = false;
    // Inside the tap: nothing was awaited before this. A failure is in the snapshot.
    unawaited(next.start().catchError((Object _) {}));
    _changed();
  }

  void _drop() {
    final old = _session;
    _session = null;
    old
      ?..removeListener(_changed)
      ..dispose();
  }

  void _changed() {
    final session = _session;
    if (_disposed || session == null) return;
    _state.value = session.value;
    if (_on) {
      _wasOn = true;
      // Begun: the dialog does not come back after it.
      if (_asked == _Dialog.start) _closeDialog();
    }
    _tell();
  }

  // What the chat itself is drawn from: the rest is drawn by the parts, from [state].
  Object _shape() {
    final now = _state.value;
    return (now.status, now.reading, now.autopilot, _dismissed);
  }

  void _tell() {
    final now = _shape();
    if (now == _drawn) return;
    _drawn = now;
    notifyListeners();
  }

  VoidCallback _register(Future<bool> Function(String words) send) {
    _sender = send;
    return () {
      if (_sender == send) _sender = null;
    };
  }

  String _pause() => _session?.pause() ?? '';
  void _resume() => _session?.resume();
  void _cancel() => _session?.cancel();
  void _sendNow() => _session?.sendNow();
  void _stopReading() => _session?.stopReading();
  void _read(String id) => _session?.read(id);
  void _finish(String id) => _session?.finishReading(id);
  void _autopilotOff() => _session?.autopilotOff();

  // ── the dialogs ──

  void _open(_Dialog which) {
    final chat = _host;
    if (_disposed || _dialog != null || chat == null || !chat.mounted) return;
    late final Route<void> route;
    // The buttons of a dialog on its way out do nothing.
    bool shown() => identical(_dialog, route);
    void close() {
      if (shown()) _closeDialog();
    }

    route = voiceDialogRoute(
      VoiceScopes.of(chat),
      changes: this,
      builder: (context) => switch (which) {
        _Dialog.start => VoiceTurnsStartDialog(
          options: _options,
          onStart: (autopilot) {
            if (!shown()) return;
            _consents[_agreement] = (autopilot: autopilot, warned: _options.warnAutopilot);
            _closeDialog();
            // Inside the tap: nothing may be awaited before this.
            _begin(autopilot);
          },
          onCancel: close,
          onSettings: switch (_options.onSettings) {
            final settings? => () {
              if (!shown()) return;
              _closeDialog();
              settings();
            },
            null => null,
          },
        ),
        _Dialog.setUp => VoiceTurnsSetupDialog(
          onClose: close,
          onSetUp: switch (_options.onSetUp) {
            final setUp? => () {
              if (!shown()) return;
              _closeDialog();
              setUp();
            },
            null => null,
          },
        ),
      },
    );
    _dialog = route;
    _asked = which;
    unawaited(
      Navigator.of(chat, rootNavigator: true).push(route).whenComplete(() {
        // Closed by the system's "back" too.
        if (identical(_dialog, route)) {
          _dialog = null;
          _asked = null;
        }
      }),
    );
  }

  void _closeDialog() {
    final route = _dialog;
    _dialog = null;
    _asked = null;
    if (route == null || !route.isActive) return;
    void close() {
      if (!route.isActive) return;
      final navigator = route.navigator!;
      route.isCurrent ? navigator.pop() : navigator.removeRoute(route);
    }

    // The state changed while the frame was being drawn.
    if (SchedulerBinding.instance.schedulerPhase == SchedulerPhase.persistentCallbacks) {
      WidgetsBinding.instance.addPostFrameCallback((_) => close());
    } else {
      close();
    }
  }

  // ── the parts ──

  /// Why the mode switched itself off, while that is to be said.
  String? _closedKey() {
    final now = _state.value;
    final closed = now.closed;
    if (!_options.showClosed || _on || closed == null || _dismissed) return null;
    return switch (closed.reason) {
      VoiceTurnsCloseReason.silence => 'turns.closedSilence',
      VoiceTurnsCloseReason.time => 'turns.closedTime',
      VoiceTurnsCloseReason.error => switch (voiceProblemOf(closed.error)) {
        VoiceViewProblem.notAllowed => 'voice.errorPermission',
        VoiceViewProblem.lost => 'voice.errorLost',
        VoiceViewProblem.network => 'voice.errorNetwork',
        VoiceViewProblem.unknown => 'turns.closedError',
        _ => 'voice.errorMicrophone',
      },
      VoiceTurnsCloseReason.stopped || VoiceTurnsCloseReason.left => null,
    };
  }

  @override
  AgentChatTurnsParts parts(
    BuildContext context, {
    required bool compact,
    required String chatId,
    bool composer = true,
  }) {
    _chatId = chatId;
    final o = _options;
    final now = _state.value;
    final on = _on;
    final closed = _closedKey();
    return AgentChatTurnsParts(
      active: on,
      header: on && (o.showTimer || (o.showAutopilot && now.autopilot))
          ? _Head(controller: this, compact: compact)
          : null,
      clocked: on && o.showTimer,
      composer: !composer
          ? null
          : ComposerVoiceTurns(
              label: AgentLabels.of(context).t('turns.title'),
              onToggle: toggle,
              register: _register,
              onPause: _pause,
              onSent: _resume,
              on: on,
              paused: now.status == VoiceTurnsStatus.paused,
              tone: switch (now.status) {
                VoiceTurnsStatus.working => ChatTurnsTone.working,
                VoiceTurnsStatus.reading => ChatTurnsTone.answer,
                _ => ChatTurnsTone.person,
              },
              face: on && o.showFace ? _Face(controller: this) : null,
              slot: on ? _Slot(controller: this) : null,
              showButton: o.showButton,
              disabled: o.disabled,
            ),
      reading: ChatTurnsReading(
        on: on,
        current: switch (now.reading) {
          final r? => (messageId: r.messageId, from: r.from),
          null => null,
        },
        read: _read,
        stop: _stopReading,
        finish: _finish,
        showReadMark: o.showReadMark,
        showFinishReading: o.showFinishReading,
        showPlayingMark: o.showPlayingMark,
      ),
      dock: closed == null
          ? null
          : _Closed(
              key: const ValueKey('turns-closed'),
              words: AgentLabels.of(context).t(closed),
              onDismiss: () {
                _dismissed = true;
                _tell();
              },
            ),
      extra: _Extra(controller: this),
    );
  }

  /// The line a screen reader is told: the state, never each word heard. The countdown is said
  /// once, not every second.
  String _announced(AgentLabels l) {
    final now = _state.value;
    if (!_on) return _wasOn ? l.t('turns.ended') : '';
    if (now.status == VoiceTurnsStatus.countdown) {
      if (now.countdown case final countdown?) {
        return l.t('turns.sendingIn', {'seconds': (countdown.ms / 1000).ceil()});
      }
    }
    return voiceTurnsTitle(now, l);
  }

  @override
  void dispose() {
    _closeDialog();
    _disposed = true;
    _drop();
    _state.dispose();
    super.dispose();
  }
}

class _Face extends StatelessWidget {
  const _Face({required this.controller});
  final VoiceTurnsController controller;

  @override
  Widget build(BuildContext context) => ValueListenableBuilder(
    valueListenable: controller.state,
    builder: (context, now, _) {
      final built = VoiceTurnsFace(
        key: const ValueKey('turns-face-built'),
        snapshot: now,
        levels: controller._session?.subscribeLevel,
        onCancel: controller._cancel,
        onResume: controller._resume,
        showWave: controller.options.showWave,
      );
      return controller.options.faceBuilder?.call(context, now, built) ?? built;
    },
  );
}

class _Slot extends StatelessWidget {
  const _Slot({required this.controller});
  final VoiceTurnsController controller;

  @override
  Widget build(BuildContext context) => ValueListenableBuilder(
    valueListenable: controller.state,
    builder: (context, now, _) => VoiceTurnsSlot(
      snapshot: now,
      onSendNow: controller._sendNow,
      onStopReading: controller._stopReading,
    ),
  );
}

/// The header's indicator: "Autopilot" and the clock.
class _Head extends StatelessWidget {
  const _Head({required this.controller, required this.compact});
  final VoiceTurnsController controller;
  final bool compact;

  @override
  Widget build(BuildContext context) => ValueListenableBuilder(
    valueListenable: controller.state,
    builder: (context, now, _) {
      final t = AgentChatTheme.of(context);
      final o = controller.options;
      final parts = [
        if (o.showAutopilot && now.autopilot)
          VoiceAutopilotBadge(
            key: const ValueKey('turns-autopilot'),
            compact: compact,
            onOff: controller._autopilotOff,
          ),
        if (o.showTimer)
          VoiceTimer(
            key: const ValueKey('turns-timer'),
            seconds: now.seconds,
            compact: compact,
            name: AgentLabels.of(context).t('turns.title'),
            tone: t.turn,
          ),
      ];
      return compact
          ? VoicePill(tone: t.turn, children: parts)
          : Wrap(
              spacing: 10,
              runSpacing: 6,
              alignment: WrapAlignment.end,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: parts,
            );
    },
  );
}

/// Why the mode switched itself off (`.awr-turnsclosed`).
class _Closed extends StatelessWidget {
  const _Closed({super.key, required this.words, required this.onDismiss});
  final String words;
  final VoidCallback onDismiss;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return Semantics(
      container: true,
      explicitChildNodes: true,
      liveRegion: true,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
        decoration: BoxDecoration(
          border: Border.all(color: t.border),
          borderRadius: BorderRadius.circular(t.radiusCard),
        ),
        child: Row(
          spacing: 10,
          children: [
            Expanded(
              child: Text(
                words,
                style: t.text(size: t.fontSize * 0.93, color: t.muted),
              ),
            ),
            ChatLinkButton(
              key: const ValueKey('turns-closed-dismiss'),
              label: AgentLabels.of(context).t('dismiss'),
              onPressed: onDismiss,
            ),
          ],
        ),
      ),
    );
  }
}

/// What lies over the chat: what a screen reader is told, and the chat's place for the dialogs.
class _Extra extends StatefulWidget {
  const _Extra({required this.controller});
  final VoiceTurnsController controller;

  @override
  State<_Extra> createState() => _ExtraState();
}

class _ExtraState extends State<_Extra> {
  VoiceTurnsController get _c => widget.controller;

  @override
  void initState() {
    super.initState();
    _c._host = context;
  }

  @override
  void didUpdateWidget(_Extra old) {
    super.didUpdateWidget(old);
    if (old.controller._host == context) old.controller._host = null;
    _c._host = context;
  }

  @override
  void dispose() {
    if (_c._host == context) _c._host = null;
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Align(
    alignment: AlignmentDirectional.topStart,
    child: ValueListenableBuilder(
      valueListenable: _c.state,
      builder: (context, _, _) => Semantics(
        key: const ValueKey('turns-status'),
        container: true,
        liveRegion: true,
        label: _c._announced(AgentLabels.of(context)),
        child: const SizedBox(width: 1, height: 1),
      ),
    ),
  );
}
