// The web: no other isolate - the fit runs here, after the current event.
import 'dart:typed_data';

Future<(Uint8List, String?)?> runFit((Uint8List, String?)? Function() fit) => Future(() => fit());
