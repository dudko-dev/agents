// Why a request to one of the person's servers got no answer (the web app's `unreachableError`,
// `providers/local.ts`). On a device nothing answered. In a browser there are three reasons that
// look the same to a page, told apart here: the permission to reach this device or the local
// network is refused; something answers a plain request there, so the server runs but refuses
// this page (CORS); or nothing answers.

import 'package:dudko_agent/dudko_agent.dart';

import 'probe_stub.dart' if (dart.library.js_interop) 'probe_web.dart' as platform;

Future<ProviderError> unreachableError(String base) => platform.unreachableError(base);

/// Why the person's Cloudflare AI Gateway at [root] gave no answer (the web's `listGateway`):
/// offline; Cloudflare's own host, which no page can call; the permission refused; something
/// answers there but refuses this page (CORS); or nothing answers. On a device there is no CORS:
/// nothing answered.
Future<ProviderError> gatewayUnreachableError(String root) =>
    platform.gatewayUnreachableError(root);

/// The page's origin, which a server must let call it (null on a device).
String? pageOrigin() => platform.pageOrigin();

/// The servers a person usually runs, by their port, and the setting that lets a page call each
/// (the servers' own words, not translated).
final _servers = <(int, String, String Function(String origin))>[
  (11434, 'Ollama', (origin) => 'OLLAMA_ORIGINS=$origin'),
  (1234, 'LM Studio', (_) => 'lms server start --cors'),
  (9931, 'llama.cpp', (origin) => 'llama-server --cors-origins $origin'),
  (8080, 'llama.cpp', (origin) => 'llama-server --cors-origins $origin'),
  (8000, 'vLLM', (origin) => 'vllm serve … --allowed-origins \'["$origin"]\''),
];

/// The setting to change for the server at [base] (guessed by its port), or all of them.
String corsFixFor(String base, String origin) {
  final uri = Uri.tryParse(base);
  final port = uri != null && uri.hasPort ? uri.port : null;
  final known = _servers.where((s) => s.$1 == port).firstOrNull;
  if (known != null) return '${known.$2}: ${known.$3(origin)}';
  return [
    for (final s in _servers)
      if (s.$1 != 8080) '${s.$2}: ${s.$3(origin)}',
  ].join('; ');
}

/// Where a server's host is: `loopback` (this device), `local` (the local network) or `public`.
String addressSpaceOf(String url) {
  final host = Uri.tryParse(url)?.host.toLowerCase() ?? '';
  if (host == 'localhost' || host.endsWith('.localhost') || host == '::1') return 'loopback';
  final v4 = RegExp(r'^(\d+)\.(\d+)\.(\d+)\.(\d+)$').firstMatch(host);
  if (v4 != null) {
    final a = int.parse(v4[1]!), b = int.parse(v4[2]!);
    if (a == 127) return 'loopback';
    if (a == 10 || (a == 172 && b >= 16 && b <= 31) || (a == 192 && b == 168)) return 'local';
    return a == 169 && b == 254 ? 'local' : 'public';
  }
  if (host.contains(':')) {
    if (RegExp(r'^::ffff:7f[0-9a-f]{2}:').hasMatch(host)) return 'loopback';
    final local =
        RegExp(r'^f[cd][0-9a-f]{0,2}:').hasMatch(host) ||
        RegExp(r'^fe[89ab][0-9a-f]?:').hasMatch(host);
    return local ? 'local' : 'public';
  }
  return host.endsWith('.local') ? 'local' : 'public';
}
