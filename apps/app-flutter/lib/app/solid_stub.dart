// Off the web: nothing beyond what Flutter reports (`solid.dart`).

import 'package:flutter/foundation.dart';

/// The browser asks for less transparency or more contrast: never, off the web.
final ValueListenable<bool> systemAsksSolid = ValueNotifier(false);
