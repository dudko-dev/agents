// The state machine of a voice conversation's screen: what stands where, and what a tap does
// (agent-web-react's `voice/use-voice-chat.tsx`). It opens no microphone and runs no agent.
//
// Guards, each with a test in test/voice_screen_test.dart: `onStart` only from a tap and inside it,
// autopilot only after its warning, `allow` only from the Allow button, the indicator shown while
// the microphone is not off, a failure put away staying away until the next start.

import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/scheduler.dart';
import 'package:material_ui/material_ui.dart';

import '../../l10n/labels.dart';
import '../../theme/theme.dart';
import '../../widgets/giving_column.dart';
import '../../widgets/voice_slot.dart';
import '../session/approvals.dart';
import '../session/session.dart';
import '../session/tasks.dart';
import '../session/tasks_view.dart';
import '../session/view.dart';
import 'approval.dart';
import 'bar.dart';
import 'dialog.dart';
import 'header.dart';
import 'options.dart';
import 'parts.dart';
import 'screen.dart';
import 'tasks.dart';

/// The screen of a conversation by voice, for `AgentChat(voice: controller)`: the header's button
/// and indicator, the bar in the message box's place, the screen on a narrow or low chat and the
/// dialog before a start. It is driven by [state]; the host starts and ends the conversation in
/// [onStart] and [onEnd]. With [tasks] the list of background tasks is drawn: on the screen, over
/// the bar or in a column beside a wide chat, also after the conversation while they go on.
/// Dispose it with the widget that made it.
class VoiceScreenController extends ChangeNotifier implements AgentChatVoice {
  VoiceScreenController({
    required this.state,
    required this.onStart,
    required this.onEnd,
    required this.onAnswer,
    this.onMute,
    this.onAutopilotOff,
    this.onSendOverheard,
    this.onRetry,
    this.onDismiss,
    this.onWayChange,
    this.levels,
    this.tasks,
    this.onStopTask,
    VoiceScreenOptions options = const VoiceScreenOptions(),
  }) : _options = options {
    _wasOn = _on;
    state.addListener(_changed);
    tasks?.addListener(_tasksChanged);
    _drawn = _shape();
  }

  /// The conversation now (`voiceViewStateOf`).
  final ValueListenable<VoiceViewState> state;

  /// Called inside the person's tap - the header's button when no dialog is needed, the dialog's
  /// Start, Retry - and never otherwise: open the microphone from here.
  final void Function(VoiceStartChoice choice) onStart;

  /// End the conversation now.
  final VoidCallback onEnd;

  /// The person's tap on a request for approval.
  final void Function(String id, VoiceApprovalDecision decision) onAnswer;

  /// Turn the microphone off and on for a while: without it there is no such control.
  final VoidCallback? onMute;

  /// Without it the header only says that autopilot is on.
  final VoidCallback? onAutopilotOff;

  /// "Send" beside what it overheard: without it there is no such button.
  final void Function(String id)? onSendOverheard;

  /// After a failure, inside the tap. Default: [onStart] with the last choice.
  final VoidCallback? onRetry;

  /// The person put a failure away.
  final VoidCallback? onDismiss;

  /// The person picked another way in the dialog. A host that sets `options.way` sets the new one.
  final void Function(String id)? onWayChange;

  /// The microphone's level, 0 to 1, as it changes: only the circle and the wave are drawn again.
  /// Without it `state.level` is shown.
  final ValueListenable<double>? levels;

  /// The background tasks (`VoiceChatSnapshot.tasks`). The request on the screen says which task
  /// asks it; without this there is no list.
  final ValueListenable<List<VoiceChatTask>>? tasks;

  /// Stop one (`VoiceChat.stopTask`); false: it could not be. Without it there is no Stop.
  final bool Function(String id)? onStopTask;

  VoiceScreenOptions get options => _options;
  VoiceScreenOptions _options;
  set options(VoiceScreenOptions value) {
    if (identical(value, _options)) return;
    _noteFocus();
    _options = value;
    notifyListeners();
  }

  // The message box is wanted beside the conversation; the chat in place of the screen.
  var _text = false;
  var _chat = false;
  // The person closed the failure; one of a conversation started since shows.
  var _putAway = false;
  var _wasOn = false;
  VoiceStartChoice? _last;
  // The tasks the person has stopped, and the ended ones put away (new ones are shown again).
  final _stopping = <String>{};
  var _away = const <String>{};
  // Requests of tasks whose card had no room in a row: the chat shows them. A taller window (a
  // phone turned upright) may have it, so it is measured again.
  final _noRoom = <String>{};
  var _height = 0.0;
  // What of the list is drawn otherwise: a Stop said.
  final _listChanged = ValueNotifier(0);
  Route<void>? _dialog;
  var _disposed = false;
  late Object _drawn;

  // The chat's place in the tree: the scopes of what is drawn over it.
  BuildContext? _host;
  // The indicators and buttons in a header now.
  var _heads = 0;

  final _screenFocus = FocusNode(debugLabel: 'voice screen', skipTraversal: true);
  final _barFocus = FocusNode(debugLabel: 'voice bar', skipTraversal: true);
  final _headFocus = FocusNode(debugLabel: 'voice header', canRequestFocus: false);
  final _entryFocus = FocusNode(debugLabel: 'voice entry');
  // The conversation was asked for from the message box's button, which the keyboard was on.
  var _fromEntry = false;
  FocusNode? _held;

  /// The one rule of the indicator: whatever else is shown, it is there while this is true.
  bool get _on => state.value.microphone != VoiceMicrophone.off;

  VoicePhase get _phase => voicePhaseOf(state.value);

  bool get _active => _phase != VoicePhase.off && !(_phase == VoicePhase.error && _putAway);

  VoiceViewApproval? get _asked => switch (_phase) {
    VoicePhase.closing || VoicePhase.error || VoicePhase.off => null,
    _ => state.value.approval,
  };

  List<VoiceChatTask> get _tasks => [
    for (final task in tasks?.value ?? const <VoiceChatTask>[])
      if (!task.isOver || !_away.contains(task.id)) task,
  ];

  /// What only the chat can show brings the chat into view, as the host's `needsChat` does.
  bool get _needsChat =>
      _options.needsChat ||
      voiceTasksNeedChat(
        _tasks,
        asking: state.value.approval?.id,
        stopping: _stopping,
        noRoom: _noRoom,
      );

  /// The request as the views draw it: it says which task asks.
  VoiceViewApproval _named(VoiceViewApproval approval) {
    final asks = voiceTaskOfApproval(tasks?.value ?? const [], id: approval.id);
    return asks == null ? approval : approval.withTask(voiceTaskTitle(asks));
  }

  VoiceViewState _namedState(VoiceViewState now) => switch (now.approval) {
    final approval? => now.copyWith(approval: _named(approval)),
    null => now,
  };

  /// What the chat itself is drawn from: the rest is drawn by the parts, from [state].
  Object _shape() => (_on, _active, _asked?.id, _text, _chat, _tasks.isEmpty, _needsChat);

  void _tasksChanged() {
    _noteFocus();
    _tell();
  }

  void _stopTask(String id) {
    final stop = onStopTask;
    if (stop == null || _stopping.contains(id) || !stop(id) || _disposed) return;
    _stopping.add(id);
    _listChanged.value++;
    _tell();
  }

  void _putTasksAway() {
    _noteFocus();
    _away = {for (final task in tasks?.value ?? const <VoiceChatTask>[]) task.id};
    _listChanged.value++;
    _tell();
  }

  void _crowded(String id) {
    if (_disposed || !_noRoom.add(id)) return;
    _noteFocus();
    _tell();
  }

  void _changed() {
    _noteFocus();
    if (_on) {
      _wasOn = true;
      _putAway = false;
      if (_fromEntry) {
        _fromEntry = false;
        WidgetsBinding.instance.addPostFrameCallback((_) => _takeFocus());
      }
      // Begun, by these buttons or by other means: the dialog does not come back after it.
      _closeDialog();
    } else if (_phase == VoicePhase.off) {
      _text = false;
      _chat = false;
      _putAway = false;
    }
    _tell();
  }

  void _tell() {
    final now = _shape();
    if (now == _drawn) return;
    _drawn = now;
    notifyListeners();
  }

  // ── starting ──

  VoiceStartChoice get _plain =>
      VoiceStartChoice(way: _options.way ?? _options.ways.firstOrNull?.id);

  /// The person's tap: nothing may be awaited, or put off to another frame, before [onStart].
  void _start(VoiceStartChoice choice) {
    _last = choice;
    _putAway = false;
    _closeDialog();
    onStart(choice);
    if (!_disposed) _tell();
  }

  /// What the header's button does, for a host's own button. Call it from a tap: it starts the
  /// conversation at once when nothing is to be asked before it, else it opens the dialog.
  void open(BuildContext context) {
    if (_disposed || _options.disabled || _on || _dialog != null) return;
    if (!_options.confirm && !_options.warnAutopilot) return _start(_plain);
    final chat = _host;
    late final Route<void> route;
    // The buttons of a dialog on its way out do nothing.
    bool shown() => identical(_dialog, route);
    route = voiceStartRoute(
      VoiceScopes.of(chat != null && chat.mounted ? chat : context),
      changes: this,
      options: () => _options,
      onStart: (choice) {
        if (shown()) _start(choice);
      },
      onCancel: () {
        if (!shown()) return;
        _fromEntry = false;
        _closeDialog();
      },
      onWayChange: onWayChange,
    );
    _dialog = route;
    unawaited(
      Navigator.of(context, rootNavigator: true).push(route).whenComplete(() {
        // Closed by the system's "back" too.
        if (identical(_dialog, route)) _dialog = null;
      }),
    );
  }

  void _closeDialog() {
    final route = _dialog;
    _dialog = null;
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

  void _retry() {
    final own = onRetry;
    if (own == null) return _start(_last ?? _plain);
    _putAway = false;
    own();
  }

  void _dismiss() {
    _noteFocus();
    _putAway = true;
    onDismiss?.call();
    if (!_disposed) _tell();
  }

  void _show({bool? text, bool? chat}) {
    _noteFocus();
    _text = text ?? _text;
    _chat = chat ?? _chat;
    _tell();
  }

  // ── the focus: from a view that goes away to the one that took its place ──

  void _noteFocus() {
    if (_screenFocus.hasFocus || _barFocus.hasFocus || _headFocus.hasFocus) {
      _hold(FocusManager.instance.primaryFocus);
    }
  }

  void _hold(FocusNode? node) {
    final first = _held == null;
    _held = node;
    if (first && node != null) WidgetsBinding.instance.addPostFrameCallback((_) => _keepFocus());
  }

  void _keepFocus() {
    final held = _held;
    _held = null;
    // Still there: the person's own move of the focus is left alone.
    if (_disposed || held == null || held.parent != null) return;
    if (_screenFocus.hasFocus || _barFocus.hasFocus || _headFocus.hasFocus) return;
    for (final node in [_screenFocus, _barFocus, _entryFocus]) {
      if (node.parent != null && node.canRequestFocus) return node.requestFocus();
    }
  }

  /// The conversation began from the message box, where the button is gone now (or is Send): the
  /// focus goes to what took over, unless the person has put it elsewhere.
  void _takeFocus() {
    if (_disposed || _screenFocus.hasFocus || _barFocus.hasFocus || _headFocus.hasFocus) return;
    final at = FocusManager.instance.primaryFocus;
    if (at != null && at is! FocusScopeNode && at != _entryFocus) return;
    for (final node in [_screenFocus, _barFocus]) {
      if (node.parent != null && node.canRequestFocus) return node.requestFocus();
    }
  }

  // ── the parts ──

  VoiceActions get _actions => VoiceActions(
    onEnd: onEnd,
    onRetry: _retry,
    onDismiss: _dismiss,
    onMute: onMute,
    onSendOverheard: onSendOverheard,
  );

  /// The list where [screen] is true on the voice screen, else over the bar (a line that opens
  /// it) or, not [compact], in a column beside the chat.
  Widget _list({required bool screen, required bool compact}) => ListenableBuilder(
    listenable: Listenable.merge([tasks, state, _listChanged]),
    builder: (context, _) => VoiceTaskList(
      tasks: _tasks,
      onStop: onStopTask == null ? null : _stopTask,
      stopping: _stopping,
      compact: compact,
      titled: !screen,
      ended: !_on,
      // Beside the transcript and over the bar the chat's own card is in view.
      onAnswer: screen ? onAnswer : null,
      asking: state.value.approval?.id,
      onNoRoom: _crowded,
      onDismiss: _on ? null : _putTasksAway,
    ),
  );

  @override
  AgentChatVoiceParts parts(BuildContext context, {required bool compact, bool composer = true}) {
    // The layout may change with this drawing, and a view with it.
    _noteFocus();
    final height = MediaQuery.sizeOf(context).height;
    if (height > _height) _noRoom.clear();
    _height = height;
    final screen = !_text && compact && !_chat && !_needsChat;
    final active = _active;
    final asked = _asked;
    final listed = _tasks.isNotEmpty;
    final VoidCallback? toggle;
    final String? action;
    if (_text) {
      (toggle, action) = (() => _show(text: false), 'voice.backToVoice');
    } else if (compact) {
      (toggle, action) = (
        () => _show(chat: screen),
        screen ? 'voice.showChat' : 'voice.showScreen',
      );
    } else {
      (toggle, action) = (null, null);
    }
    final place = composer ? _options.buttonPlace : VoiceButtonPlace.header;
    final inBox = place == VoiceButtonPlace.send;
    return AgentChatVoiceParts(
      active: _on,
      // What this view asks about is not asked a second time by the transcript.
      approvalId: active ? asked?.id : null,
      // Not while a conversation that failed still stands in the box's place: the button would be
      // there under it, its moment without a press over, when Close is tapped twice.
      entry: _on || active || !inBox
          ? null
          : AgentChatVoiceEntry(
              onStart: () {
                final chat = _host;
                _fromEntry = _entryFocus.hasFocus;
                open(chat != null && chat.mounted ? chat : context);
              },
              label: AgentLabels.of(context).t('voice.title'),
              icon: VoiceIcons.headphones,
              disabled: _options.disabled,
              focusNode: _entryFocus,
            ),
      header: !_on && inBox
          ? null
          : _VoiceHead(controller: this, compact: compact, onPressed: toggle, action: action),
      screen: active && screen
          ? Focus(
              key: const ValueKey('voice-screen'),
              focusNode: _screenFocus,
              skipTraversal: true,
              child: ListenableBuilder(
                listenable: Listenable.merge([state, tasks]),
                builder: (context, _) => VoiceScreen(
                  state: _namedState(state.value),
                  actions: _actions,
                  levels: levels,
                  onAnswer: onAnswer,
                  onText: () => _show(text: true),
                  tasks: _tasks.isEmpty ? null : _list(screen: true, compact: false),
                ),
              ),
            )
          : null,
      dock: _docked(
        above: listed && compact && !(active && screen)
            ? _list(screen: false, compact: true)
            : null,
        bar: active && !screen ? _dock() : null,
        asking: asked != null,
      ),
      dockAlone: active && !screen && !_text,
      side: listed && !compact ? _VoiceSide(list: _list(screen: false, compact: false)) : null,
      extra: _VoiceExtra(controller: this),
    );
  }

  /// Over the message box: the tasks, and the request and the bar of a conversation under them.
  /// The list gives way, the bar's buttons stay whole. Where even the list's line has no room
  /// (large text, a phone on its side) a request is shown without the list, and else all of it
  /// scrolls, the bar in view.
  Widget? _docked({Widget? above, Widget? bar, required bool asking}) {
    if (above == null) return bar;
    final list = Padding(
      key: const ValueKey('voice-tasks-dock'),
      padding: const EdgeInsets.only(bottom: 8),
      child: above,
    );
    if (bar == null) return list;
    return LayoutBuilder(
      builder: (context, box) {
        final em = emOf(context);
        // The list's line; the bar; a request's least.
        final line = math.max(44.0, 3.5 * em) + 8;
        final need =
            line + math.max(56.0, 2.6 * em) + (asking ? math.min(120.0, box.maxHeight / 2) + 8 : 0);
        if (box.maxHeight >= need) {
          return GivingColumn(gives: 0, least: line, children: [list, bar]);
        }
        // Never a request scrolled so that Allow is seen without what it allows.
        if (asking) return bar;
        return ReachableScroll(
          newest: true,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [list, bar],
          ),
        );
      },
    );
  }

  Widget _dock() => Padding(
    key: const ValueKey('voice-dock'),
    padding: EdgeInsets.only(bottom: _text ? 0 : 8),
    child: Focus(
      focusNode: _barFocus,
      skipTraversal: true,
      child: ListenableBuilder(
        listenable: Listenable.merge([state, tasks]),
        // The request gives way to the bar, whose buttons stay - but never all of its room.
        builder: (context, _) => LayoutBuilder(
          builder: (context, box) => GivingColumn(
            gives: 0,
            gap: 8,
            least: _asked == null ? 0 : math.min(120, box.maxHeight / 2),
            children: [
              if (_asked case final approval?)
                VoiceApprovalCard(approval: _named(approval), onAnswer: onAnswer)
              else
                const SizedBox.shrink(),
              SingleChildScrollView(
                primary: false,
                child: VoiceBar(
                  state: state.value,
                  actions: _actions,
                  levels: levels,
                  onVoice: _text ? () => _show(text: false, chat: false) : null,
                  onText: _text ? null : () => _show(text: true),
                ),
              ),
            ],
          ),
        ),
      ),
    ),
  );

  /// The line a screen reader is told: the state, never each word heard or said.
  String _announced(AgentLabels l) {
    final now = state.value;
    final phase = _phase;
    if (phase == VoicePhase.off) return _wasOn ? l.t('voice.ended') : '';
    final status = voiceStatusText(now, l);
    if (phase == VoicePhase.error) {
      return [status, voiceHintText(now, l)].where((s) => s.isNotEmpty).join('. ');
    }
    final asked = phase == VoicePhase.waiting ? now.approval : null;
    return asked == null
        ? status
        : '$status. ${asked.title ?? l.t('voice.allowTitle')} ${asked.question}';
  }

  @override
  void dispose() {
    _disposed = true;
    state.removeListener(_changed);
    tasks?.removeListener(_tasksChanged);
    _listChanged.dispose();
    _closeDialog();
    // The chat's widgets let go of them first.
    for (final node in [_screenFocus, _barFocus, _headFocus, _entryFocus]) {
      node.dispose();
    }
    super.dispose();
  }
}

/// The column of the list beside a wide chat.
class _VoiceSide extends StatelessWidget {
  const _VoiceSide({required this.list});
  final Widget list;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return Container(
      key: const ValueKey('voice-side'),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 18),
      decoration: BoxDecoration(
        color: t.cardBg,
        border: BorderDirectional(start: BorderSide(color: t.border)),
      ),
      child: Align(alignment: Alignment.topCenter, child: list),
    );
  }
}

/// The header's part: the way in, or the indicator while the microphone is not off.
class _VoiceHead extends StatefulWidget {
  const _VoiceHead({
    required this.controller,
    required this.compact,
    required this.onPressed,
    required this.action,
  });
  final VoiceScreenController controller;
  final bool compact;
  final VoidCallback? onPressed;
  final String? action;

  @override
  State<_VoiceHead> createState() => _VoiceHeadState();
}

class _VoiceHeadState extends State<_VoiceHead> {
  @override
  void initState() {
    super.initState();
    widget.controller._heads++;
  }

  @override
  void didUpdateWidget(_VoiceHead old) {
    super.didUpdateWidget(old);
    if (old.controller == widget.controller) return;
    old.controller._heads--;
    widget.controller._heads++;
  }

  @override
  void dispose() {
    widget.controller._heads--;
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.controller;
    final l = AgentLabels.of(context);
    return Focus(
      focusNode: c._headFocus,
      canRequestFocus: false,
      skipTraversal: true,
      child: ValueListenableBuilder(
        valueListenable: c.state,
        builder: (context, now, _) {
          if (!c._on) {
            return VoiceEntry(
              key: const ValueKey('voice-entry'),
              focusNode: c._entryFocus,
              onPressed: c._options.disabled ? null : () => c.open(context),
            );
          }
          final parts = [
            if (now.autopilot)
              VoiceAutopilotBadge(
                key: const ValueKey('voice-autopilot'),
                compact: widget.compact,
                onOff: c.onAutopilotOff,
              ),
            VoiceTimer(
              key: const ValueKey('voice-timer'),
              seconds: now.elapsedSeconds,
              compact: widget.compact,
              onPressed: widget.onPressed,
              action: switch (widget.action) {
                final key? => l.t(key),
                null => null,
              },
            ),
          ];
          // Two lines where the two do not stand side by side (a thin column).
          return widget.compact
              ? VoicePill(children: parts)
              : Wrap(
                  spacing: 10,
                  runSpacing: 6,
                  alignment: WrapAlignment.end,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: parts,
                );
        },
      ),
    );
  }
}

/// What lies over the chat: what a screen reader is told, and the indicator wherever something
/// covers the header's - a side panel, a sheet or a dialog, another page, a header without it.
class _VoiceExtra extends StatefulWidget {
  const _VoiceExtra({required this.controller});
  final VoiceScreenController controller;

  @override
  State<_VoiceExtra> createState() => _VoiceExtraState();
}

class _VoiceExtraState extends State<_VoiceExtra> {
  // The pages and dialogs the chat is in, from the inside out.
  var _routes = const <ModalRoute<Object?>>[];
  var _headless = false;
  var _watching = false;
  OverlayEntry? _over;

  VoiceScreenController get _c => widget.controller;

  @override
  void initState() {
    super.initState();
    _c._host = context;
    _c.state.addListener(_changed);
  }

  @override
  void didUpdateWidget(_VoiceExtra old) {
    super.didUpdateWidget(old);
    if (old.controller == _c) return;
    old.controller.state.removeListener(_changed);
    if (old.controller._host == context) old.controller._host = null;
    _c._host = context;
    _c.state.addListener(_changed);
    _watch();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final routes = <ModalRoute<Object?>>[];
    BuildContext? at = context;
    while (at != null) {
      if (ModalRoute.of(at) case final route?) routes.add(route);
      at = at.findAncestorStateOfType<NavigatorState>()?.context;
    }
    _routes = routes;
    _watch();
  }

  void _changed() {
    if (!_c._on) _cover(false);
    _watch();
  }

  /// Looked at after each frame drawn while the microphone is not off (looking asks for none):
  /// whatever came over the header drew one.
  void _watch() {
    if (_watching || !_c._on) return;
    _watching = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _watching = false;
      if (!mounted || !_c._on) return;
      _cover(_outOfSight() || _routes.any((r) => r.isActive && !r.isCurrent));
      if (_headless != (_c._heads == 0)) setState(() => _headless = _c._heads == 0);
      _watch();
    });
  }

  /// A chat kept alive with a host's page in its place draws nothing of its own.
  bool _outOfSight() {
    RenderObject? at = context.findRenderObject();
    while (at != null) {
      if (at is RenderOffstage && at.offstage) return true;
      at = at.parent;
    }
    return !Visibility.of(context);
  }

  void _cover(bool covered) {
    if (covered == (_over != null)) return;
    if (!covered) {
      _over!
        ..remove()
        ..dispose();
      _over = null;
      return;
    }
    // An entry of the overlay's own stays over every page and dialog shown after it.
    final overlay = Overlay.maybeOf(context, rootOverlay: true);
    if (overlay == null) return;
    final scopes = VoiceScopes.of(context);
    _over = OverlayEntry(
      builder: (context) => scopes.wrap(SafeArea(child: _Float(controller: _c))),
    );
    overlay.insert(_over!);
  }

  @override
  void dispose() {
    _c.state.removeListener(_changed);
    if (_c._host == context) _c._host = null;
    _over
      ?..remove()
      ..dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final covered = AgentChatVoiceCover.of(context) || _headless;
    return Stack(
      children: [
        if (_c.tasks case final tasks?)
          Align(
            alignment: AlignmentDirectional.bottomStart,
            child: ListenableBuilder(
              listenable: Listenable.merge([tasks, _c._listChanged]),
              builder: (context, _) =>
                  VoiceTasksAnnouncer(tasks: tasks.value, stopping: {..._c._stopping}),
            ),
          ),
        Align(
          alignment: AlignmentDirectional.topStart,
          child: ValueListenableBuilder(
            valueListenable: _c.state,
            builder: (context, _, _) => Semantics(
              key: const ValueKey('voice-status'),
              container: true,
              liveRegion: true,
              label: _c._announced(AgentLabels.of(context)),
              child: const SizedBox(width: 1, height: 1),
            ),
          ),
        ),
        if (covered) Positioned.fill(child: _Float(controller: _c)),
      ],
    );
  }
}

/// The indicator over what covers the header: seen, never in the way of a tap.
class _Float extends StatelessWidget {
  const _Float({required this.controller});
  final VoiceScreenController controller;

  @override
  Widget build(BuildContext context) => IgnorePointer(
    child: ExcludeSemantics(
      child: ValueListenableBuilder(
        valueListenable: controller.state,
        builder: (context, now, _) => !controller._on
            ? const SizedBox.shrink()
            : Padding(
                padding:
                    const EdgeInsets.all(10) +
                    EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
                child: Align(
                  alignment: AlignmentDirectional.bottomEnd,
                  child: VoiceTimer(
                    key: const ValueKey('voice-float'),
                    seconds: now.elapsedSeconds,
                    over: true,
                  ),
                ),
              ),
      ),
    ),
  );
}
