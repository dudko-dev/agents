// The search field at the top of a side panel: a magnifier, the text, a × that clears it. The ×
// has its place all the time (it fades in and out), so the text never shifts; Esc clears.

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../theme/theme.dart';
import 'icons.dart';
import 'motion.dart';
import 'parts.dart';

class PanelSearchField extends StatefulWidget {
  const PanelSearchField({
    super.key,
    required this.name,
    required this.controller,
    required this.focusNode,
    required this.label,
    required this.clearLabel,
    required this.onSubmit,
    required this.onArrowDown,
  });

  /// The keys' stem (`chat-search`, `file-search`).
  final String name;
  final TextEditingController controller;
  final FocusNode focusNode;
  final String label;
  final String clearLabel;

  /// Enter: the first result.
  final VoidCallback onSubmit;

  /// Arrow down: on to the results.
  final VoidCallback onArrowDown;

  @override
  State<PanelSearchField> createState() => _PanelSearchFieldState();
}

class _PanelSearchFieldState extends State<PanelSearchField> {
  @override
  void initState() {
    super.initState();
    widget.focusNode.addListener(_changed);
    widget.controller.addListener(_changed);
  }

  @override
  void dispose() {
    widget.focusNode.removeListener(_changed);
    widget.controller.removeListener(_changed);
    super.dispose();
  }

  void _changed() => setState(() {});

  KeyEventResult _key(FocusNode node, KeyEvent event) {
    if (event is! KeyDownEvent) return KeyEventResult.ignored;
    final value = widget.controller.value;
    // A key that belongs to an input method composing a word is its own.
    if (value.composing.isValid && !value.composing.isCollapsed) return KeyEventResult.ignored;
    if (event.logicalKey == LogicalKeyboardKey.escape && value.text.isNotEmpty) {
      // Taken here: the same key does not close the panel too.
      widget.controller.clear();
      return KeyEventResult.handled;
    }
    if (event.logicalKey == LogicalKeyboardKey.arrowDown) {
      widget.onArrowDown();
      return KeyEventResult.handled;
    }
    return KeyEventResult.ignored;
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final motion = ChatMotion.of(context);
    final bar = ChatPanelScope.barOf(context);
    final coarse = bar || ChatPointerScope.coarseOf(context);
    final focused = widget.focusNode.hasFocus;
    final filled = widget.controller.text.isNotEmpty;
    final size = coarse ? 16.0 : 13.0;
    final clearBox = coarse ? 40.0 : 28.0;
    return Padding(
      padding: EdgeInsets.fromLTRB(bar ? 8 : 10, bar ? 8 : 2, bar ? 8 : 10, 8),
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        excludeFromSemantics: true,
        onTap: widget.focusNode.requestFocus,
        child: MouseRegion(
          cursor: SystemMouseCursors.text,
          child: AnimatedContainer(
            key: ValueKey('${widget.name}-box'),
            duration: motion.fade,
            curve: motion.curve,
            constraints: BoxConstraints(minHeight: coarse ? minTarget : 34),
            padding: const EdgeInsetsDirectional.only(start: 10, end: 1),
            decoration: BoxDecoration(
              color: Color.lerp(t.bg, t.subtle, 0.55),
              borderRadius: BorderRadius.circular(10),
              border: Border.all(color: focused ? t.accent : t.border),
            ),
            child: Row(
              children: [
                TweenAnimationBuilder<Color?>(
                  duration: motion.fade,
                  curve: motion.curve,
                  tween: ColorTween(end: focused ? t.accent : t.icon),
                  builder: (context, color, _) =>
                      ExcludeSemantics(child: chatIcon(AwrIcons.search, size: 14, color: color!)),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Focus(
                    canRequestFocus: false,
                    skipTraversal: true,
                    onKeyEvent: _key,
                    child: Semantics(
                      // Empty, the field is named by its placeholder: not said twice.
                      label: filled ? widget.label : null,
                      child: Material(
                        type: MaterialType.transparency,
                        child: TextField(
                          key: ValueKey(widget.name),
                          controller: widget.controller,
                          focusNode: widget.focusNode,
                          textInputAction: TextInputAction.search,
                          autocorrect: false,
                          enableSuggestions: false,
                          maxLines: 1,
                          style: t.text(size: size),
                          cursorColor: t.accent,
                          onSubmitted: (_) => widget.onSubmit(),
                          // Enter keeps the field: the results are walked from here.
                          onEditingComplete: () {},
                          decoration: InputDecoration(
                            isCollapsed: true,
                            filled: false,
                            contentPadding: EdgeInsets.zero,
                            border: InputBorder.none,
                            enabledBorder: InputBorder.none,
                            focusedBorder: InputBorder.none,
                            hintText: widget.label,
                            hintStyle: t.text(size: size, color: t.muted),
                            hintMaxLines: 1,
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
                AnimatedOpacity(
                  duration: motion.fade,
                  curve: motion.curve,
                  opacity: filled ? 1 : 0,
                  child: IgnorePointer(
                    ignoring: !filled,
                    child: ExcludeFocus(
                      excluding: !filled,
                      child: ExcludeSemantics(
                        excluding: !filled,
                        child: ChatIconButton(
                          key: ValueKey('${widget.name}-clear'),
                          icon: AwrIcons.x,
                          iconSize: 14,
                          size: clearBox,
                          tooltip: widget.clearLabel,
                          onPressed: () {
                            widget.controller.clear();
                            widget.focusNode.requestFocus();
                          },
                        ),
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
