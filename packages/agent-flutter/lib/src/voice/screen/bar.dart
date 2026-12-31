// The conversation in the message box's place (agent-web-react's `VoiceBar.tsx`, `.awr-voicebar`):
// the microphone, the state, the wave, the ways out.

import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter/rendering.dart';
import 'package:material_ui/material_ui.dart';

import '../../l10n/labels.dart';
import '../../theme/theme.dart';
import '../../widgets/header_row.dart';
import '../../widgets/icons.dart';
import '../../widgets/motion.dart';
import '../../widgets/room.dart';
import '../../widgets/settled_press.dart';
import '../session/view.dart';
import 'orb.dart';
import 'parts.dart';

class VoiceBar extends StatelessWidget {
  const VoiceBar({
    super.key,
    required this.state,
    required this.actions,
    this.levels,
    this.onText,
    this.onVoice,
  });
  final VoiceViewState state;
  final VoiceActions actions;
  final ValueListenable<double>? levels;

  /// Back to the message box; the conversation goes on.
  final VoidCallback? onText;

  /// Shown above the message box: the way back to the voice view.
  final VoidCallback? onVoice;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final em = emOf(context);
    final phase = voicePhaseOf(state);
    final failed = phase == VoicePhase.error;
    final hint = failed ? voiceHintText(state, l) : '';
    final name = voiceAssistantName(state, l);
    final overheard = failed || phase == VoicePhase.closing ? null : state.overheard;
    final low = ChatRoom.lowOf(context);
    final strong = t.text(weight: FontWeight.w600);
    final mode = switch (orbModeOf(state)) {
      VoiceOrbMode.error => VoiceOrbMode.idle,
      final m => m,
    };

    return Semantics(
      container: true,
      explicitChildNodes: true,
      label: l.t('voice.title'),
      child: ChatRiseIn(
        enabled: !stillMotion(context),
        child: Container(
          padding: EdgeInsets.symmetric(horizontal: 11, vertical: low ? 3 : 9),
          decoration: BoxDecoration(
            color: t.composerBg,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: t.border),
          ),
          child: LayoutBuilder(
            builder: (context, box) {
              final width = box.maxWidth;
              // A narrow bar: round buttons with their signs; narrower, no room for a wave.
              final round = width <= 37 * em;
              final wave = width > 22 * em;
              Widget action(String word, VoidCallback onPressed, AwrIconData icon, {bool? end}) {
                final last = end ?? false;
                return round
                    ? VoiceControl(
                        name: word,
                        onPressed: onPressed,
                        circle: (focused) => VoiceCircle(
                          icon: icon,
                          size: 44,
                          iconSize: 20,
                          end: last,
                          focused: focused,
                        ),
                      )
                    : VoiceWordButton(
                        label: word,
                        onPressed: onPressed,
                        danger: last,
                        radius: 10,
                        color: last ? const Color(0x00000000) : t.subtle,
                      );
              }

              final copy = ConstrainedBox(
                constraints: BoxConstraints(minWidth: math.min(7 * em, width * 0.28)),
                child: failed
                    ? Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(voiceStatusText(state, l), style: strong),
                          if (hint.isNotEmpty)
                            Text(
                              hint,
                              style: t.text(size: t.fontSize * 0.86, color: t.muted),
                            ),
                        ],
                      )
                    : _NameOver(
                        name: Tooltip(
                          message: name,
                          excludeFromSemantics: true,
                          child: Text(
                            name,
                            maxLines: 1,
                            softWrap: false,
                            overflow: TextOverflow.ellipsis,
                            style: t
                                .text(size: t.fontSize * 0.79, color: t.muted)
                                .copyWith(height: 1.25),
                          ),
                        ),
                        child: RoomForWords(
                          words: [
                            for (final word in const [
                              'listening',
                              'thinking',
                              'speaking',
                              'working',
                              'waiting',
                            ])
                              l.t('voice.$word'),
                          ],
                          style: strong,
                          child: Text(voiceStatusText(state, l), style: strong),
                        ),
                      ),
              );
              final buttons = failed
                  ? [
                      // It appears by itself, perhaps under a finger that meant another
                      // button: a press at once opens no microphone.
                      SettledPress(
                        child: VoiceWordButton(
                          key: const ValueKey('voice-retry'),
                          label: l.t('voice.retry'),
                          filled: true,
                          radius: 10,
                          onPressed: actions.onRetry,
                        ),
                      ),
                      VoiceWordButton(
                        key: const ValueKey('voice-dismiss'),
                        label: l.t('close'),
                        radius: 10,
                        color: t.subtle,
                        onPressed: actions.onDismiss,
                      ),
                    ]
                  : [
                      if (onVoice case final f?)
                        action(l.t('voice.backToVoice'), f, VoiceIcons.headphones),
                      if (onText case final f?) action(l.t('voice.text'), f, VoiceIcons.keyboard),
                      action(l.t('voice.end'), actions.onEnd, AwrIcons.x, end: true),
                    ];
              final mic = VoiceMic(state: state, onMute: actions.onMute, size: 44, iconSize: 20);
              return Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (overheard != null)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 6),
                      child: VoiceOverheard(
                        words: overheard,
                        onSend: actions.onSendOverheard,
                        spread: true,
                      ),
                    ),
                  // Why it failed, whole, and two buttons in words: under each other where the
                  // bar is narrow.
                  if (failed && round) ...[
                    Row(
                      children: [
                        mic,
                        const SizedBox(width: 12),
                        Expanded(child: copy),
                      ],
                    ),
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 6),
                      child: Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        alignment: WrapAlignment.end,
                        children: buttons,
                      ),
                    ),
                  ] else
                    ConstrainedBox(
                      constraints: const BoxConstraints(minHeight: 44),
                      child: HeaderRow(
                        gap: 12,
                        children: [
                          mic,
                          HeaderPart(fit: HeaderFit.shrink, child: copy),
                          HeaderPart(
                            fit: HeaderFit.fill,
                            child: wave && !failed
                                ? VoiceWave(mode: mode, level: state.level, levels: levels)
                                : const SizedBox.shrink(),
                          ),
                          Row(mainAxisSize: MainAxisSize.min, spacing: 8, children: buttons),
                        ],
                      ),
                    ),
                ],
              );
            },
          ),
        ),
      ),
    );
  }
}

/// [name] over [child], as wide as the child: a long name takes no width of its own.
class _NameOver extends MultiChildRenderObjectWidget {
  _NameOver({required Widget name, required Widget child}) : super(children: [name, child]);

  @override
  RenderObject createRenderObject(BuildContext context) =>
      _RenderNameOver()..direction = Directionality.of(context);

  @override
  void updateRenderObject(BuildContext context, RenderObject renderObject) =>
      (renderObject as _RenderNameOver)
        ..direction = Directionality.of(context)
        ..markNeedsLayout();
}

class _NameData extends ContainerBoxParentData<RenderBox> {}

class _RenderNameOver extends RenderBox
    with
        ContainerRenderObjectMixin<RenderBox, _NameData>,
        RenderBoxContainerDefaultsMixin<RenderBox, _NameData> {
  var direction = TextDirection.ltr;

  @override
  void setupParentData(RenderBox child) {
    if (child.parentData is! _NameData) child.parentData = _NameData();
  }

  Size _lay(BoxConstraints c, ChildLayouter lay, {bool place = false}) {
    final body = lay(lastChild!, c.copyWith(minHeight: 0));
    final name = lay(firstChild!, BoxConstraints(maxWidth: body.width));
    if (place) {
      (firstChild!.parentData! as _NameData).offset = Offset(
        direction == TextDirection.rtl ? body.width - name.width : 0,
        0,
      );
      (lastChild!.parentData! as _NameData).offset = Offset(0, name.height);
    }
    return c.constrain(Size(body.width, body.height + name.height));
  }

  @override
  void performLayout() => size = _lay(constraints, ChildLayoutHelper.layoutChild, place: true);

  @override
  Size computeDryLayout(BoxConstraints constraints) =>
      _lay(constraints, ChildLayoutHelper.dryLayoutChild);

  @override
  void paint(PaintingContext context, Offset offset) => defaultPaint(context, offset);

  @override
  bool hitTestChildren(BoxHitTestResult result, {required Offset position}) =>
      defaultHitTestChildren(result, position: position);
}
