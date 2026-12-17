// No page to listen to off the web: a paste is the composer's Ctrl+V / Cmd+V
// (`clipboardComposerFiles`).

import 'pick_files.dart';

/// Listen for files pasted into the page (Flutter web only): a no-op here.
void Function() listenForPastedFiles({
  required bool Function() wants,
  required void Function(List<PickedFile> files) onFiles,
  required int readCap,
}) => () {};
