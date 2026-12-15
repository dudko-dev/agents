// The Dart VM: the fit in another isolate.
import 'dart:isolate';
import 'dart:typed_data';

Future<(Uint8List, String?)?> runFit((Uint8List, String?)? Function() fit) => Isolate.run(fit);
