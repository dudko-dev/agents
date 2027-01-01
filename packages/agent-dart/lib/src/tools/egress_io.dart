// The Dart VM's transport of the egress policy (the Node core's `safe-fetch.ts`): the checks are
// on the path of the request itself, not a pre-flight that could be raced.
//
//  - DNS is resolved by OUR lookup, inside the connect: the addresses that were judged are the
//    addresses that are connected to. A name with ANY unacceptable address is refused whole.
//  - TLS is verified against the NAME (SNI and the certificate), never switched off.
//  - No redirect is followed here: the guarded fetch judges every hop and asks again.
//  - A new connection per request, no system proxy, no cookie, nothing reused across a decision.
//  - The body is what comes out after decompression, so the size cap counts that.
//  - A stop or the time limit closes the socket wherever the request is, the TLS handshake
//    included, and nothing is connected once it fired (a lookup that answers late).

import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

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
            // The lookup may have outlived the request: nothing is connected then.
            request.signal.throwIfAborted();
            final port = uri.hasPort ? uri.port : (uri.scheme == 'https' ? 443 : 80);
            final gone = Completer<Socket>();
            var cancelled = false;
            // Lets go of whatever the attempt holds right now.
            void Function()? abandon;
            void cancel() {
              if (cancelled) return;
              cancelled = true;
              abandon?.call();
              gone.completeError(const SocketException('the connection was cancelled'));
            }

            Future<Socket> connect() async {
              Object? last;
              for (final address in addresses) {
                if (cancelled) break;
                try {
                  // The socket goes to the judged address - never to the name again.
                  if (uri.scheme != 'https') {
                    final task = await Socket.startConnect(address, port);
                    abandon = task.cancel;
                    if (cancelled) task.cancel();
                    final socket = await task.socket;
                    abandon = socket.destroy;
                    if (cancelled) socket.destroy();
                    return socket;
                  }
                  final task = await RawSocket.startConnect(address, port);
                  abandon = task.cancel;
                  if (cancelled) task.cancel();
                  final raw = await task.socket;
                  abandon = raw.close;
                  try {
                    if (cancelled) throw const SocketException('the connection was cancelled');
                    // The name is what the certificate is checked against (and the SNI). The
                    // handshake is made on the raw socket, which stays ours to close: once
                    // SecureSocket.secure has taken a Socket's, destroy() no longer reaches it.
                    final secured = _SecuredSocket(
                      await RawSecureSocket.secure(raw, host: uri.host, context: context),
                    );
                    abandon = secured.destroy;
                    return secured;
                  } on Object {
                    unawaited(raw.close());
                    rethrow;
                  }
                } on Object catch (err) {
                  last = err;
                }
              }
              throw last ?? const SocketException('the connection was cancelled');
            }

            // A handshake whose socket was closed under it never ends: `gone` ends the wait.
            return ConnectionTask.fromSocket(Future.any([connect(), gone.future]), cancel);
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
        if (request.body != null) {
          // As a browser sends a text body: UTF-8, its length declared. `req.write` would take
          // the header's charset, and Latin-1 without one.
          final bytes = utf8.encode(request.body!);
          req.contentLength = bytes.length;
          req.add(bytes);
        }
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

// A [Socket] over a [RawSecureSocket], as dart:io's own SecureSocket is (its `_Socket`), made
// here because dart:io gives no way to build one from a handshake done on a raw socket.
class _SecuredSocket extends Stream<Uint8List> implements Socket {
  _SecuredSocket(this._raw) {
    _in = StreamController<Uint8List>(
      sync: true,
      onListen: () => _raw.readEventsEnabled = true,
      onPause: () => _raw.readEventsEnabled = false,
      onResume: () => _raw.readEventsEnabled = true,
      onCancel: () {
        if (!_destroyed) _raw.shutdown(SocketDirection.receive);
      },
    );
    _writer = _SecuredWriter(_raw);
    _out = IOSink(_writer);
    _raw
      ..readEventsEnabled = false
      ..writeEventsEnabled = false
      ..listen(_onEvent, onError: _onError, onDone: _onDone, cancelOnError: true);
  }

  final RawSecureSocket _raw;
  late final StreamController<Uint8List> _in;
  late final _SecuredWriter _writer;
  late final IOSink _out;
  bool _destroyed = false;

  void _onEvent(RawSocketEvent event) {
    switch (event) {
      case RawSocketEvent.read:
        if (_destroyed || _in.isClosed) return;
        final data = _raw.read();
        if (data != null) _in.add(data);
      case RawSocketEvent.write:
        _writer.write();
      case RawSocketEvent.readClosed:
        if (!_in.isClosed) _in.close();
      case RawSocketEvent.closed:
        break;
    }
  }

  void _onDone() {
    if (!_in.isClosed) _in.close();
    _writer.end();
  }

  void _onError(Object error, StackTrace stackTrace) {
    if (!_in.isClosed) {
      _in.addError(error, stackTrace);
      _in.close();
    }
    _writer.end(error, stackTrace);
  }

  @override
  void destroy() {
    if (_destroyed) return;
    _destroyed = true;
    _writer.stop();
    unawaited(_raw.close());
    if (!_in.isClosed) _in.close();
  }

  @override
  StreamSubscription<Uint8List> listen(
    void Function(Uint8List data)? onData, {
    Function? onError,
    void Function()? onDone,
    bool? cancelOnError,
  }) => _in.stream.listen(onData, onError: onError, onDone: onDone, cancelOnError: cancelOnError);

  @override
  Encoding get encoding => _out.encoding;
  @override
  set encoding(Encoding value) => _out.encoding = value;
  @override
  void add(List<int> data) => _out.add(data);
  @override
  void addError(Object error, [StackTrace? stackTrace]) =>
      throw UnsupportedError('Cannot send errors on sockets');
  @override
  Future<void> addStream(Stream<List<int>> stream) => _out.addStream(stream);
  @override
  void write(Object? object) => _out.write(object);
  @override
  void writeAll(Iterable<dynamic> objects, [String separator = '']) =>
      _out.writeAll(objects, separator);
  @override
  void writeCharCode(int charCode) => _out.writeCharCode(charCode);
  @override
  void writeln([Object? object = '']) => _out.writeln(object);
  @override
  Future<void> flush() => _out.flush();
  @override
  Future<void> close() async => _out.close();
  @override
  Future<void> get done async => _out.done;

  @override
  InternetAddress get address => _raw.address;
  @override
  InternetAddress get remoteAddress => _raw.remoteAddress;
  @override
  int get port => _raw.port;
  @override
  int get remotePort => _raw.remotePort;
  @override
  bool setOption(SocketOption option, bool enabled) => _raw.setOption(option, enabled);
  @override
  Uint8List getRawOption(RawSocketOption option) => _raw.getRawOption(option);
  @override
  void setRawOption(RawSocketOption option) => _raw.setRawOption(option);
}

// What the IOSink of a [_SecuredSocket] writes into: the source is held back while the socket's
// buffer is full, until it says it can take more.
class _SecuredWriter implements StreamConsumer<List<int>> {
  _SecuredWriter(this._raw);
  final RawSecureSocket _raw;
  StreamSubscription<List<int>>? _from;
  Completer<void>? _added;
  List<int> _chunk = const [];
  int _at = 0;

  @override
  Future<void> addStream(Stream<List<int>> stream) {
    final added = _added = Completer<void>();
    _from = stream.listen(
      (chunk) {
        _chunk = chunk;
        _at = 0;
        write();
      },
      onError: (Object error, StackTrace stackTrace) => end(error, stackTrace),
      onDone: end,
      cancelOnError: true,
    );
    return added.future;
  }

  void write() {
    final from = _from;
    if (from == null) return;
    try {
      if (_at < _chunk.length) _at += _raw.write(_chunk, _at, _chunk.length - _at);
    } on Object catch (error, stackTrace) {
      end(error, stackTrace);
      return;
    }
    if (_at < _chunk.length) {
      if (!from.isPaused) from.pause();
      _raw.writeEventsEnabled = true;
    } else if (from.isPaused) {
      from.resume();
    }
  }

  void stop() {
    _from?.cancel();
    _from = null;
  }

  void end([Object? error, StackTrace? stackTrace]) {
    if (error != null) stop();
    final added = _added;
    _added = null;
    if (added == null) return;
    error == null ? added.complete() : added.completeError(error, stackTrace);
  }

  @override
  Future<void> close() async => _raw.shutdown(SocketDirection.send);
}
