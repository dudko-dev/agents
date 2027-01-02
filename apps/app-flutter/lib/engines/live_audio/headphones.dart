// What MainActivity.kt (Android) and AppDelegate.swift (iOS) tell: whether headphones of any kind
// are there. `record` lists microphones only, and most headphones have none.

import 'package:flutter/services.dart';

const headphonesChannel = MethodChannel('dev.dudko.agent/audio');

/// True when it cannot be told: then nothing is said through the loudspeaker for all to hear.
Future<bool> headphonesConnected() async {
  try {
    return await headphonesChannel.invokeMethod<bool>('headphones') ?? true;
  } on PlatformException {
    return true;
  } on MissingPluginException {
    return true;
  }
}

/// Android's API level (31 is Android 12); null when it cannot be told.
Future<int?> androidApiLevel() async {
  try {
    return await headphonesChannel.invokeMethod<int>('apiLevel');
  } on PlatformException {
    return null;
  } on MissingPluginException {
    return null;
  }
}
