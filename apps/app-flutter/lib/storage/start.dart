// Where the app keeps its data, chosen by the platform at start-up: SQLite behind the storage
// ports on a device (with the one-time move of the old database), IndexedDB behind the same ports
// on the web (the old sembast database moved to it the same way). `start_io.dart` /
// `start_web.dart`.

export 'start_types.dart';
export 'start_web.dart' if (dart.library.io) 'start_io.dart';
