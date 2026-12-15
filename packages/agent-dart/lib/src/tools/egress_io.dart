// The Dart VM's transport of the egress policy (the Node core's `safe-fetch.ts`): the checks are
// on the path of the request itself, not a pre-flight that could be raced.
//
//  - DNS is resolved by OUR lookup, inside the connect: the addresses that were judged are the
//    addresses that are connected to. A name with ANY unacceptable address is refused whole.
//  - TLS is verified against the NAME (SNI and the certificate), never switched off.
//  - No redirect is followed here: the guarded fetch judges every hop and asks again.
//  - A new connection per request, no system proxy, no cookie, nothing reused across a decision.
//  - The body is what comes out after decompression, so the size cap counts that.

import 'dart:async';
import 'dart:io';

import '../abort.dart';
import 'egress.dart';

const pinsAddresses = true;

Future<List<ResolvedAddress>> _systemLookup(String hostname) async {
  final all = await InternetAddress.lookup(hostname);
  return [
    for (final a in all) ResolvedAddress(a.address, a.type == InternetAddressType.IPv6 ? 6 : 4),
  ];
}

// The addresses a request to `host` may be made to: every one of them judged, or none.
Future<List<InternetAddress>> _judged(String host, ResolvedEgressPolicy policy) async {
  final name = normalizeHost(host);
  if (parseIp(name) != null) {
    assertEgressAddress(name, policy, name);
    return [InternetAddress(name)];
  }
  final List<ResolvedAddress> found;
  try {
    found = await (policy.lookup ?? _systemLookup)(name);
  } on EgressError {
    rethrow;
  } on Object {
    throw EgressError('dns', 'egress failed: $name did not resolve');
  }
  if (found.isEmpty) throw EgressError('dns', 'egress failed: $name did not resolve');
  final out = <InternetAddress>[];
  // Fail closed: one bad address condemns the name.
  for (final a in found) {
    assertEgressAddress(a.address, policy, name);
    final address = InternetAddress.tryParse(a.address);
    if (address == null) {
      throw EgressError('dns', 'egress failed: $name resolved to something that is not an address');
    }
    out.add(address);
  }
  return out;
}

EgressTransport? createPinnedTransport(ResolvedEgressPolicy Function() policyOf) =>
    (request) async {
      final policy = policyOf();
      final url = request.url;
      final secure = url.scheme == 'https';
      SecurityContext? context;
      if (secure && policy.trustedCertificates != null) {
        context = SecurityContext(withTrustedRoots: true)
          ..setTrustedCertificatesBytes(policy.trustedCertificates!);
      }
      // What the connect refused, kept as it was: HttpClient wraps what its factory throws.
      EgressError? refused;
      final client = HttpClient(context: context)
        ..findProxy = ((_) => 'DIRECT')
        ..autoUncompress = true
        ..idleTimeout = Duration.zero
        ..connectionFactory = (uri, proxyHost, proxyPort) async {
          try {
            final addresses = await _judged(uri.host, policy);
            final port = uri.hasPort ? uri.port : (uri.scheme == 'https' ? 443 : 80);
            var cancelled = false;
            ConnectionTask<Socket>? current;
            Future<Socket> connect() async {
              Object? last;
              for (final address in addresses) {
                if (cancelled) break;
                try {
                  // The socket goes to the judged address - never to the name again.
                  final task = await Socket.startConnect(address, port);
                  current = task;
                  final socket = await task.socket;
                  if (uri.scheme != 'https') return socket;
                  try {
                    // The name is what the certificate is checked against (and the SNI).
                    return await SecureSocket.secure(socket, host: uri.host, context: context);
                  } on Object {
                    socket.destroy();
                    rethrow;
                  }
                } on Object catch (err) {
                  last = err;
                }
              }
              throw last ?? const SocketException('the connection was cancelled');
            }

            return ConnectionTask.fromSocket(connect(), () {
              cancelled = true;
              current?.cancel();
            });
          } on EgressError catch (err) {
            refused = err;
            rethrow;
          }
        };
      var closed = false;
      void close() {
        if (closed) return;
        closed = true;
        client.close(force: true);
      }

      final stop = request.signal.addListener(close);
      void finish() {
        stop();
        close();
      }

      try {
        request.signal.throwIfAborted();
        final req = await client.openUrl(request.method, url);
        req
          ..followRedirects = false
          ..persistentConnection = false;
        // Nothing of the runtime's rides along.
        req.headers.removeAll(HttpHeaders.userAgentHeader);
        req.headers.set(HttpHeaders.acceptEncodingHeader, 'identity');
        request.headers.forEach((name, value) => req.headers.set(name, value));
        if (request.body != null) req.write(request.body);
        final res = await req.close();
        final headers = <String, String>{};
        res.headers.forEach((name, values) => headers[name.toLowerCase()] = values.join(', '));
        final encoded = (headers[HttpHeaders.contentEncodingHeader] ?? '').trim().isNotEmpty;
        final head = request.method == 'HEAD';
        return EgressResponse(
          status: res.statusCode,
          headers: headers,
          url: url.toString(),
          body: _until(head ? const Stream<List<int>>.empty() : res, request.signal, finish),
          encoded: encoded,
        );
      } on Object {
        finish();
        if (refused != null) throw refused!;
        if (request.signal.aborted) throw request.signal.reason ?? AbortError();
        rethrow;
      }
    };

// The body until it ends, fails, is let go of, or the signal fires (the socket is closed then,
// and the reader told why). `done` runs once.
Stream<List<int>> _until(Stream<List<int>> source, AbortSignal signal, void Function() done) {
  late final StreamController<List<int>> out;
  StreamSubscription<List<int>>? sub;
  void Function()? unlisten;
  var finished = false;
  void end() {
    if (finished) return;
    finished = true;
    unlisten?.call();
    done();
  }

  out = StreamController<List<int>>(
    onListen: () {
      if (signal.aborted) {
        out.addError(signal.reason ?? AbortError());
        end();
        out.close();
        return;
      }
      unlisten = signal.addListener(() {
        if (finished) return;
        out.addError(signal.reason ?? AbortError());
        unawaited(sub?.cancel());
        end();
        out.close();
      });
      sub = source.listen(
        out.add,
        onError: (Object e, StackTrace st) {
          if (finished) return;
          out.addError(e, st);
          end();
          out.close();
        },
        onDone: () {
          if (finished) return;
          end();
          out.close();
        },
      );
    },
    onPause: () => sub?.pause(),
    onResume: () => sub?.resume(),
    onCancel: () async {
      try {
        await sub?.cancel();
      } finally {
        end();
      }
    },
  );
  return out.stream;
}
