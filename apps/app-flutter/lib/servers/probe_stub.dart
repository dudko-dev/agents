// On a device there is no CORS and no permission to ask about: nothing answered (`probe.dart`).

import 'package:dudko_agent/dudko_agent.dart';

Future<ProviderError> unreachableError(String base) async =>
    ProviderError('local-unreachable', detail: {'url': base});

Future<ProviderError> gatewayUnreachableError(String root) async =>
    ProviderError('cf-unreachable', detail: {'url': root});

/// The page's origin (what a server must allow): none on a device.
String? pageOrigin() => null;
