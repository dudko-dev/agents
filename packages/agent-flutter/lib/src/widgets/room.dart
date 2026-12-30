// What a chat's height leaves its parts.

import 'package:material_ui/material_ui.dart';

/// A chat this high or lower (a phone on its side, a keyboard up, a small window) is slim: its
/// header without margins, its composer's toolbar in the field's row where it fits.
const lowChat = 420.0;

/// The room of the chat around its footer.
class ChatRoom extends InheritedWidget {
  const ChatRoom({super.key, required this.low, required this.composer, required super.child});

  /// The chat is [lowChat] or lower.
  final bool low;

  /// The most the composer may take: the chat less its header and a strip of the transcript.
  final double composer;

  static ChatRoom? of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<ChatRoom>();

  static bool lowOf(BuildContext context) => of(context)?.low ?? false;

  @override
  bool updateShouldNotify(ChatRoom old) => old.low != low || old.composer != composer;
}
