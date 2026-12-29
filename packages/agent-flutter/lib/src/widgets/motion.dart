// How the chat's moving parts move (`motion` of the web chat, the `--awr-motion-*` tokens of its
// stylesheet): soft, ease-out, about 150-220 ms - and nothing travels when the device asks for
// reduced motion.

import 'package:flutter/widgets.dart';

import '../theme/theme.dart';

/// How the chat moves (`<AgentChat motion>`): [auto] - soft movement, and a short fade with no
/// movement when the device asks for reduced motion; [reduced] - that fade always; [none] -
/// nothing animates.
enum AgentMotion { auto, reduced, none }

/// The [AgentMotion] in scope (`AgentChat.motion`; without one: [AgentMotion.auto]).
class ChatMotionScope extends InheritedWidget {
  const ChatMotionScope({super.key, required this.motion, required super.child});
  final AgentMotion motion;

  static AgentMotion of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<ChatMotionScope>()?.motion ?? AgentMotion.auto;

  @override
  bool updateShouldNotify(ChatMotionScope oldWidget) => oldWidget.motion != motion;
}

/// What a moving part animates with, here and now.
@immutable
class ChatMotion {
  const ChatMotion({required this.move, required this.fade, required this.curve});

  /// For what changes place or size. Zero: at once.
  final Duration move;

  /// For what only appears or disappears.
  final Duration fade;
  final Curve curve;

  static ChatMotion of(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final motion = ChatMotionScope.of(context);
    final still =
        motion != AgentMotion.auto || (MediaQuery.maybeDisableAnimationsOf(context) ?? false);
    return ChatMotion(
      move: still ? Duration.zero : t.motionBase,
      fade: motion == AgentMotion.none ? Duration.zero : t.motionFast,
      curve: t.motionCurve,
    );
  }
}
