// In a browser: offline, the permission refused, CORS, or nothing there (`probe.dart`).

import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:web/web.dart' as web;

import 'probe.dart' show addressSpaceOf, corsFixFor;

String? pageOrigin() => web.window.location.origin;

/// Whether the browser's permission for this site to reach [base]'s host is refused (Chrome's
/// Local Network Access). The legacy `local-network-access` is never asked: in older Chrome that
/// query crashes the page. Unknown (another browser): false.
Future<bool> _denied(String base) async {
  final name = switch (addressSpaceOf(base)) {
    'loopback' => 'loopback-network',
    'local' => 'local-network',
    _ => null,
  };
  if (name == null) return false;
  try {
    final descriptor = JSObject()..['name'] = name.toJS;
    final status = await web.window.navigator.permissions.query(descriptor).toDart;
    return status.state == 'denied';
  } catch (_) {
    return false;
  }
}

/// Whether anything answers there: a `no-cors` request carries no key and no header of the
/// person's, and its answer cannot be read - only that there was one.
Future<bool> _reached(String url) async {
  try {
    await web.window
        .fetch(
          url.toJS,
          web.RequestInit(
            mode: 'no-cors',
            credentials: 'omit',
            cache: 'no-store',
            referrerPolicy: 'no-referrer',
            // The only mode a browser takes for a no-cors request.
            redirect: 'follow',
          ),
        )
        .toDart;
    return true;
  } catch (_) {
    return false;
  }
}

Future<ProviderError> gatewayUnreachableError(String root) async {
  if (!web.window.navigator.onLine) return ProviderError('offline');
  final origin = web.window.location.origin;
  if (isCloudflareGatewayHost(root)) return ProviderError('cf-host', detail: {'origin': origin});
  if (await _denied(root)) return ProviderError('local-blocked', detail: {'url': root});
  if (!await _reached('$root/compat/models')) {
    return ProviderError('cf-unreachable', detail: {'url': root});
  }
  return ProviderError('cf-cors', detail: {'url': root, 'origin': origin});
}

Future<ProviderError> unreachableError(String base) async {
  if (!web.window.navigator.onLine) return ProviderError('offline');
  if (await _denied(base)) return ProviderError('local-blocked', detail: {'url': base});
  if (!await _reached('$base/models')) {
    return ProviderError('local-unreachable', detail: {'url': base});
  }
  final origin = web.window.location.origin;
  return ProviderError(
    'local-cors',
    detail: {'url': base, 'origin': origin, 'fix': corsFixFor(base, origin)},
  );
}
