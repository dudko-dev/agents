// What a chat's height leaves its parts.

import 'package:material_ui/material_ui.dart';

/// A chat this high or lower (a phone on its side, a keyboard up, a small window) is slim: its
/// header without margins, its composer's toolbar in the field's row where it fits.
const lowChat = 420.0;

/// Under this height the web's `.awr-chat--tiny`.
const tinyChat = 240.0;

/// The room of the chat around its footer.
class ChatRoom extends InheritedWidget {
  const ChatRoom({
    super.key,
    required this.low,
    required this.composer,
    this.tiny = false,
    required super.child,
  });

  /// The chat is [lowChat] or lower.
  final bool low;

  /// Lower than [tinyChat]: voice turn by turn's face is its head alone.
  final bool tiny;

  /// The most the composer may take: the chat less its header and a strip of the transcript.
  final double composer;

  static ChatRoom? of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<ChatRoom>();

  static bool lowOf(BuildContext context) => of(context)?.low ?? false;

  static bool tinyOf(BuildContext context) => of(context)?.tiny ?? false;

  @override
  bool updateShouldNotify(ChatRoom old) =>
      old.low != low || old.tiny != tiny || old.composer != composer;
}
