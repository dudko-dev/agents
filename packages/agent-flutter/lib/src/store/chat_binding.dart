// A saved chat bound to the HOST app (a port of `@dudko.dev/agent-web-ui`'s `chat-binding.ts`):
// the app names the chat to show ([ChatBinding.request] - its own state, a deep link of ITS
// routing), the chat opens it when it is saved on this device and says so in words when it is not -
// nothing created -, and tells the app which saved chat is shown whenever that changes, with why.
// The chat never changes a route by itself. An id is taken only in the chat-id shape ([isChatId]);
// anything else is ignored - never read from the store.

import 'package:flutter/foundation.dart';

/// The longest chat id read: a UUID is 36; a legacy id at most `chat-` + 12 + `-` + 12 = 30.
const int maxChatId = 40;

final RegExp _chatUuid = RegExp(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');
final RegExp _legacyChatId = RegExp(r'^chat-[0-9a-z]{1,12}-[0-9a-z]{1,12}$');

/// Whether [id] has the shape of a saved chat's id - [newChatId]'s lower-case UUID, or the
/// `chat-<time>-<random>` of chats saved by earlier versions - exactly.
bool isChatId(Object? id) =>
    id is String &&
    id.length <= maxChatId &&
    (_chatUuid.hasMatch(id) || _legacyChatId.hasMatch(id));

/// [value] when it is a chat id ([isChatId]), else null.
String? chatIdOf(Object? value) => isChatId(value) ? value as String : null;

/// Why the shown chat changed: the person's own moves `pick`, `new`, `delete`; by themselves
/// `saved` (a new chat's first save), `latest`, `not-here` (shown instead of a chat that is not on
/// this device), `other`. An app that keeps the chat in its route pushes for `pick` and `new`.
abstract final class ChatChangeCause {
  static const pick = 'pick';
  static const newChat = 'new';
  static const delete = 'delete';
  static const saved = 'saved';
  static const latest = 'latest';
  static const notHere = 'not-here';
  static const other = 'other';
}

/// What the saved chats look like now.
class ChatBindingView {
  const ChatBindingView({required this.loading, required this.currentId, required this.saved});

  /// The list is being read (nothing is decided before it is).
  final bool loading;

  /// The open conversation's id (saved or not).
  final String currentId;

  /// Whether a chat of this id is saved here.
  final bool Function(String id) saved;
}

/// The binding of the shown saved chat to the app ([notHere] / [opening] notify listeners).
class ChatBinding extends ChangeNotifier {
  ChatBinding({required this.open, required this.newChat, this.onChange});

  /// Open a saved chat; completes false when it is not on this device (nothing created).
  final Future<bool> Function(String id) open;

  /// Start a new, empty conversation.
  final void Function() newChat;

  /// The saved chat shown changed: its id (null: a new chat, not saved yet) and the cause.
  void Function(String? chatId, String cause)? onChange;

  bool _notHere = false;
  bool _opening = false;

  /// The chat asked for is not on this device: say so in words (`chatNotHere`).
  bool get notHere => _notHere;

  /// A chat asked for is being opened.
  bool get opening => _opening;

  ChatBindingView? _view;
  bool _asked = false;
  String? _known;
  String? _openingId;
  String? _pending;
  String? _landing;
  String? _landingFrom;
  // The person's move: the chat it leads to ('' for a new chat) and its cause.
  ({String to, String cause})? _intent;
  bool _missed = false;
  String? _lastCurrent;
  bool _lastSaved = false;
  bool _settled = false;
  bool _disposed = false;

  void _set({bool? notHere, bool? opening}) {
    final n = notHere ?? _notHere;
    final o = opening ?? _opening;
    if (n == _notHere && o == _opening) return;
    _notHere = n;
    _opening = o;
    if (!_disposed) notifyListeners();
  }

  String? _shownOf(ChatBindingView v) => v.saved(v.currentId) ? v.currentId : null;

  void _reconcile() {
    final v = _view;
    if (v == null || v.loading || _openingId != null || _disposed) return;
    if (_landing != null) {
      if (v.currentId == _landingFrom) return;
      _landing = null;
    }
    final shown = _shownOf(v);
    final wasCurrent = _lastCurrent;
    final wasSaved = _lastSaved;
    _lastCurrent = v.currentId;
    _lastSaved = shown != null;
    final intent = _intent;
    if (shown == _known) {
      if (intent != null && intent.to == (shown ?? '')) _intent = null;
      _missed = false;
      return;
    }
    String cause;
    if (intent != null && intent.to == (shown ?? '')) {
      cause = intent.cause;
    } else if (_missed) {
      cause = ChatChangeCause.notHere;
    } else if (shown != null && wasCurrent == shown && !wasSaved) {
      cause = ChatChangeCause.saved;
    } else if (!_settled && !_asked && shown != null) {
      cause = ChatChangeCause.latest;
    } else {
      cause = ChatChangeCause.other;
    }
    _intent = null;
    _missed = false;
    _settled = true;
    _known = shown;
    onChange?.call(shown, cause);
  }

  void _tryOpen() {
    final v = _view;
    final id = _openingId;
    if (v == null || v.loading || id == null || _disposed || _pending == id) return;
    if (v.currentId == id && v.saved(id)) {
      _openingId = null;
      _set(notHere: false, opening: false);
      _reconcile();
      return;
    }
    _pending = id;
    open(id).catchError((Object _) => false).then((found) {
      if (_pending == id) _pending = null;
      // Another chat was asked for meanwhile, or the binding is gone: that one decides.
      if (_disposed || _openingId != id) return;
      _openingId = null;
      if (!found) {
        _missed = true;
      } else if (_view != null && _view!.currentId != id) {
        _landing = id;
        _landingFrom = _view!.currentId;
      }
      _set(notHere: !found, opening: false);
      _reconcile();
    });
  }

  /// The chat the app names: opened when saved here, [notHere] when not - nothing created.
  /// Anything that is not a chat id is ignored; null after an id is a new chat.
  void request(Object? value) {
    if (_disposed) return;
    final empty = value == null || value == '';
    final id = empty ? null : chatIdOf(value);
    if (!empty && id == null) return;
    if (!_asked && id == null) return;
    if (_asked && id == _known) return;
    _asked = true;
    _known = id;
    _landing = null;
    if (id == null) {
      _openingId = null;
      _set(opening: false);
      final v = _view;
      if (v != null && !v.loading && _shownOf(v) != null) {
        newChat();
      } else {
        _reconcile();
      }
      return;
    }
    _openingId = id;
    _set(opening: true);
    _tryOpen();
  }

  /// The saved chats changed.
  void update(ChatBindingView next) {
    if (_disposed) return;
    _view = next;
    if (next.loading) return;
    if (_openingId != null) {
      _tryOpen();
    } else {
      _reconcile();
    }
  }

  /// The person's own move, told just before it is made: `pick` (with its id), `new`, `delete`
  /// (with its id).
  void intend(String cause, [String? chatId]) {
    if (_disposed) return;
    if (cause == ChatChangeCause.pick && chatId != null) {
      _intent = (to: chatId, cause: cause);
    } else if (cause == ChatChangeCause.newChat) {
      _intent = (to: '', cause: cause);
    } else if (cause == ChatChangeCause.delete && (chatId == null || chatId == _view?.currentId)) {
      _intent = (to: '', cause: cause);
    }
    if (cause != ChatChangeCause.delete || _intent?.cause == ChatChangeCause.delete) {
      _openingId = null;
      _pending = null;
      _landing = null;
    }
    _missed = false;
    _set(notHere: false, opening: false);
  }

  /// The person dismissed the notice.
  void dismiss() => _set(notHere: false);

  @override
  void dispose() {
    _disposed = true;
    _openingId = null;
    _pending = null;
    super.dispose();
  }
}
