// Where the app keeps its data, chosen by the platform at start-up: SQLite behind the storage
// ports on a device (with the one-time move of the old database), sembast on the web (it has no
// backend of the ports yet). `start_io.dart` / `start_web.dart`.

export 'start_types.dart';
export 'start_web.dart' if (dart.library.io) 'start_io.dart';
