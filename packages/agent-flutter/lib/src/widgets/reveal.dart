// Bringing one message of the transcript into view (a search result opened): the request, the
// frame around each message that lights the one asked for and lets it fade, and where in a message
// the words are.

import 'package:flutter/rendering.dart';
import 'package:flutter/widgets.dart';

import '../search/match.dart';
import '../theme/theme.dart';
import 'motion.dart';

/// A message a [MessageList] is to bring into view: it scrolls to it once it is drawn, lights it,
/// and marks the request [done].
class MessageReveal {
  MessageReveal({required this.messageId, this.words = const [], this.opened = false});
  final String messageId;

  /// What to stop at within the message (`searchWords`); none: its top.
  final List<String> words;

  /// The conversation was opened for this: it appears near the message instead of at its end.
  final bool opened;

  /// It has been shown.
  bool done = false;
}

/// The light a revealed message gets, once: a message scrolled away and back is not lit again.
class RevealFlash {
  RevealFlash(this.messageId);
  final String messageId;
  bool used = false;
}

/// Where the first of [words] is drawn under [root], in its coordinates.
Rect? matchRectIn(RenderBox root, List<String> words) {
  if (words.isEmpty) return null;
  Rect? found;
  void visit(RenderObject o) {
    if (found != null) return;
    if (o is RenderParagraph) {
      final ranges = matchRanges(o.text.toPlainText(), words);
      if (ranges.isNotEmpty) {
        final boxes = o.getBoxesForSelection(
          TextSelection(baseOffset: ranges.first.start, extentOffset: ranges.first.end),
        );
        if (boxes.isNotEmpty) {
          found = MatrixUtils.transformRect(o.getTransformTo(root), boxes.first.toRect());
          return;
        }
      }
    }
    o.visitChildren(visit);
  }

  visit(root);
  return found;
}

/// Every message of the transcript sits in one: it says where its message is ([frames]) and lights
/// it when given a [flash], fading by itself.
class MessageFrame extends StatefulWidget {
  const MessageFrame({
    super.key,
    required this.id,
    required this.flash,
    required this.frames,
    required this.child,
  });
  final String id;

  /// Light up, when this is one not used yet.
  final RevealFlash? flash;
  final Map<String, BuildContext> frames;
  final Widget child;

  @override
  State<MessageFrame> createState() => _MessageFrameState();
}

class _MessageFrameState extends State<MessageFrame> with SingleTickerProviderStateMixin {
  AnimationController? _light;

  /// Without any animation asked for the tint is simply there, and then not.
  var _fades = true;

  // The web's `awr-found`: there at once (a short fade here), held while the eye finds it, then
  // out by itself.
  static final _shape = TweenSequence<double>([
    TweenSequenceItem(tween: Tween(begin: 0, end: 1), weight: 6),
    TweenSequenceItem(tween: ConstantTween(1), weight: 49),
    TweenSequenceItem(
      tween: Tween<double>(begin: 1, end: 0).chain(CurveTween(curve: Curves.easeIn)),
      weight: 45,
    ),
  ]);

  @override
  void initState() {
    super.initState();
    widget.frames[widget.id] = context;
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _start();
  }

  @override
  void didUpdateWidget(MessageFrame oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.id != oldWidget.id && oldWidget.frames[oldWidget.id] == context) {
      oldWidget.frames.remove(oldWidget.id);
    }
    widget.frames[widget.id] = context;
    _start();
  }

  void _start() {
    final flash = widget.flash;
    if (flash == null || flash.used) return;
    flash.used = true;
    _fades = ChatMotion.of(context).fade > Duration.zero;
    // How long it is seen: not a movement, so as long where less motion is asked for.
    final light = _light ??= AnimationController(
      vsync: this,
      duration: AgentChatTheme.of(context).motionBase * 10,
      animationBehavior: AnimationBehavior.preserve,
    );
    light.forward(from: 0);
  }

  @override
  void dispose() {
    if (widget.frames[widget.id] == context) widget.frames.remove(widget.id);
    _light?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final light = _light;
    // A tint behind the message and a little around it. Always the same tree, so the message is
    // not built anew when it is lit.
    return Stack(
      clipBehavior: Clip.none,
      fit: StackFit.passthrough,
      children: [
        Positioned(
          left: -6,
          top: -6,
          right: -6,
          bottom: -6,
          child: IgnorePointer(
            child: AnimatedBuilder(
              animation: light ?? kAlwaysDismissedAnimation,
              builder: (context, _) {
                final k = light == null || !light.isAnimating
                    ? 0.0
                    : (_fades ? _shape.transform(light.value) : 1.0);
                return DecoratedBox(
                  decoration: k == 0
                      ? const BoxDecoration()
                      : BoxDecoration(
                          color: t.accent.withValues(alpha: 0.22 * k),
                          borderRadius: BorderRadius.circular(14),
                        ),
                );
              },
            ),
          ),
        ),
        widget.child,
      ],
    );
  }
}
