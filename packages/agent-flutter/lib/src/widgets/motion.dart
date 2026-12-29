// How a part arrives, folds and leaves: the stylesheet's motion tokens, and nothing moves where
// the system asks for reduced motion. Internal: not exported by the library.

import 'package:flutter/widgets.dart';

import '../theme/theme.dart';

/// Whether the system asks for reduced motion.
bool stillMotion(BuildContext context) => MediaQuery.maybeDisableAnimationsOf(context) ?? false;

/// A part that rises in as it arrives (`animation: awr-rise-in`): it fades and travels
/// `--awr-motion-rise`. With reduced motion it only fades.
class ChatRiseIn extends StatefulWidget {
  const ChatRiseIn({super.key, required this.child, this.fast = false, this.enabled = true});
  final Widget child;

  /// `--awr-motion-duration-fast` in place of the base duration.
  final bool fast;

  /// Off: what was already there when the screen was drawn does not arrive again.
  final bool enabled;

  @override
  State<ChatRiseIn> createState() => _ChatRiseInState();
}

class _ChatRiseInState extends State<ChatRiseIn> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this);
  var _started = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) return;
    _started = true;
    final t = AgentChatTheme.of(context);
    final duration = widget.fast ? t.motionFast : t.motionBase;
    if (!widget.enabled || duration == Duration.zero) {
      _c.value = 1;
    } else {
      _c.duration = duration;
      _c.forward();
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final curve = t.motionEaseOut;
    final rise = stillMotion(context) ? 0.0 : t.motionRise;
    return AnimatedBuilder(
      animation: _c,
      child: widget.child,
      builder: (context, child) {
        final v = curve.transform(_c.value);
        return Opacity(
          opacity: v.clamp(0, 1).toDouble(),
          alwaysIncludeSemantics: true,
          child: Transform.translate(offset: Offset(0, (1 - v) * rise), child: child),
        );
      },
    );
  }
}

/// A part that folds by height (`.awr-hostsettings__fold`): closed, it is not in the tree at all.
/// With reduced motion the height changes at once.
class ChatFold extends StatefulWidget {
  const ChatFold({super.key, required this.open, required this.child});
  final bool open;
  final Widget child;

  @override
  State<ChatFold> createState() => _ChatFoldState();
}

class _ChatFoldState extends State<ChatFold> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, value: widget.open ? 1 : 0);

  @override
  void didUpdateWidget(ChatFold old) {
    super.didUpdateWidget(old);
    if (old.open == widget.open) return;
    final duration = AgentChatTheme.of(context).motionBase;
    if (stillMotion(context) || duration == Duration.zero) {
      _c.value = widget.open ? 1 : 0;
    } else {
      _c.duration = duration;
      widget.open ? _c.forward() : _c.reverse();
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final curve = AgentChatTheme.of(context).motionEaseOut;
    return AnimatedBuilder(
      animation: _c,
      child: widget.child,
      builder: (context, child) => !widget.open && _c.value == 0
          ? const SizedBox.shrink()
          : _Folded(value: curve.transform(_c.value), inert: !widget.open, child: child!),
    );
  }
}

/// A part that folds away as it goes (the React package's `useExitGhosts`): [leaving], it takes no
/// press and no focus, is not read out, and [onGone] is called once it is out of sight.
class ChatLeave extends StatefulWidget {
  const ChatLeave({super.key, required this.leaving, required this.onGone, required this.child});
  final bool leaving;
  final VoidCallback onGone;
  final Widget child;

  @override
  State<ChatLeave> createState() => _ChatLeaveState();
}

class _ChatLeaveState extends State<ChatLeave> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(
    vsync: this,
    value: widget.leaving ? 0 : 1,
  );

  @override
  void initState() {
    super.initState();
    // Built already leaving - answered while scrolled out of the list: it was not in sight, so
    // it is gone at once, never left on the screen.
    if (widget.leaving) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && widget.leaving) widget.onGone();
      });
    }
  }

  @override
  void didUpdateWidget(ChatLeave old) {
    super.didUpdateWidget(old);
    if (old.leaving == widget.leaving) return;
    if (!widget.leaving) {
      _c.value = 1;
      return;
    }
    // `--awr-motion-duration-exit`: shorter than the entry.
    _c.duration = AgentChatTheme.of(context).motionExit;
    _c.reverse().whenComplete(() {
      if (mounted && widget.leaving) widget.onGone();
    });
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
    animation: _c,
    child: widget.child,
    builder: (context, child) => _Folded(value: _c.value, inert: widget.leaving, child: child!),
  );
}

/// [child] at [value] of its height and opacity; [inert] it is only a picture of itself. The same
/// widgets at every value, so the child keeps its state.
class _Folded extends StatelessWidget {
  const _Folded({required this.value, required this.inert, required this.child});
  final double value;
  final bool inert;
  final Widget child;

  @override
  Widget build(BuildContext context) => IgnorePointer(
    ignoring: inert,
    child: ExcludeSemantics(
      excluding: inert,
      child: ExcludeFocus(
        excluding: inert,
        child: ClipRect(
          clipBehavior: value >= 1 ? Clip.none : Clip.hardEdge,
          child: Align(
            alignment: AlignmentDirectional.topStart,
            heightFactor: value.clamp(0, 1).toDouble(),
            // The width the parent gave, as without the wrapping.
            child: SizedBox(
              width: double.infinity,
              child: Opacity(
                opacity: value.clamp(0, 1).toDouble(),
                alwaysIncludeSemantics: true,
                child: child,
              ),
            ),
          ),
        ),
      ),
    ),
  );
}
