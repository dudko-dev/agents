// Whether one of the person's servers may be called over plain http anywhere, not only at this
// device. A native app may: Ollama or LM Studio on another computer of a home network is the usual
// case. A page may not - a browser on an https page blocks it (mixed content), so the web build
// keeps that rule and says why. Android's cleartext setting and Apple's App Transport Security do
// not cover the Dart client the calls go through.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:flutter/foundation.dart' show kIsWeb;

import 'probe.dart' show addressSpaceOf;

const plainHttpServers = !kIsWeb;

/// Whether calls to [address] would cross a network unencrypted: plain http, and not this device.
bool travelsUnencrypted(String address) {
  final checked = checkLocalUrl(address, plainHttp: true);
  return checked.ok &&
      checked.url!.startsWith('http://') &&
      addressSpaceOf(checked.url!) != 'loopback';
}
