// The chat before its first message, as the app draws it (`EmptyState` in apps/app's
// ChatScreen.tsx under `.empty`): the mark, a greeting, what the assistant is good at, and three
// things to try - each a full-width chip that sends its words as the message.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:material_ui/material_ui.dart';

import '../settings/look.dart';
import 'controls.dart';

/// The app's three things to try (`chat.try1`..`chat.try3`).
const chatSuggestions = [
  'How many days are left until the end of the year?',
  'Sort this list and remove the duplicates: pear, apple, fig, apple, kiwi, pear',
  'Help me write a polite reply that declines an invitation',
];

class ChatEmptyState extends StatelessWidget {
  const ChatEmptyState({super.key, required this.onPick, this.enabled = true});

  /// Sends a suggestion's words as the person's message.
  final ValueChanged<String> onPick;

  /// False while the agent is not ready: the chips are there, dimmed (`.chip:disabled`).
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    // `.empty`: 34rem at most, centred, 8vh from the top, its parts 10 px apart.
    // Scrolls when the room is short (a phone held sideways, the keyboard up).
    return SingleChildScrollView(
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 544),
          child: Padding(
            padding: EdgeInsets.fromLTRB(10, MediaQuery.sizeOf(context).height * 0.08, 10, 0),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const AppMark(size: 40),
                const SizedBox(height: 10),
                Semantics(
                  header: true,
                  child: Text(
                    'How can I help?',
                    textAlign: TextAlign.center,
                    style: look.text(size: 22, weight: FontWeight.w700).copyWith(height: 1.5),
                  ),
                ),
                const SizedBox(height: 10),
                Text(
                  'Ask in any language. For exact answers, like sums, dates or tidying a list, I can '
                  'run a small program.',
                  textAlign: TextAlign.center,
                  style: look.text(color: look.muted).copyWith(height: 1.5),
                ),
                const SizedBox(height: 22),
                for (final (i, words) in chatSuggestions.indexed) ...[
                  if (i > 0) const SizedBox(height: 8),
                  _Chip(
                    key: ValueKey('try-$i'),
                    words: words,
                    onPressed: enabled ? () => onPick(words) : null,
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// `.chip`: the whole width, at least 44 px, 10 x 14, a 1 px border on the surface; the accent's
/// border when hovered; dimmed when off.
class _Chip extends StatelessWidget {
  const _Chip({super.key, required this.words, required this.onPressed});
  final String words;
  final VoidCallback? onPressed;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final chat = AgentChatTheme.of(context);
    return Opacity(
      opacity: onPressed == null ? 0.55 : 1,
      child: ChatPressable(
        onPressed: onPressed,
        semanticLabel: words,
        builder: (context, st) => Container(
          width: double.infinity,
          constraints: const BoxConstraints(minHeight: 44),
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
          foregroundDecoration: chatFocusRing(chat, st.focused, look.radius),
          decoration: BoxDecoration(
            color: look.card,
            borderRadius: BorderRadius.circular(look.radius),
            border: Border.all(color: st.hovered && onPressed != null ? look.accent : look.border),
          ),
          child: Text(words, style: look.text().copyWith(height: 1.5)),
        ),
      ),
    );
  }
}
