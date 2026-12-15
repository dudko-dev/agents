// What closing a screen would lose: the text typed in a form and not saved yet (a key, a token, a
// skill's draft) - the app's `hasUnsavedInput` (apps/app/src/ui/nav.ts), asked of the forms
// themselves since Flutter has no document to query.

import 'package:material_ui/material_ui.dart';

/// The forms of the screens above the chat, each telling whether it holds typed text.
class UnsavedInput {
  final _probes = <Object, bool Function()>{};

  /// [owner] holds text while [probe] says so; null forgets it (the form left the screen).
  void watch(Object owner, bool Function()? probe) {
    if (probe == null) {
      _probes.remove(owner);
    } else {
      _probes[owner] = probe;
    }
  }

  /// Whether any form holds text that was typed and not saved.
  bool get any => _probes.values.any((p) => p());

  /// The registry the nearest [UnsavedInputScope] gives (null outside one).
  static UnsavedInput? maybeOf(BuildContext context) =>
      context.getInheritedWidgetOfExactType<UnsavedInputScope>()?.input;
}

class UnsavedInputScope extends InheritedWidget {
  const UnsavedInputScope({super.key, required this.input, required super.child});
  final UnsavedInput input;

  @override
  bool updateShouldNotify(UnsavedInputScope old) => old.input != input;
}
