// What the model may fetch (`config.egress`, `web_fetch`): a SECURITY BOUNDARY. One test per
// guard - each is named `guard: ...` and has a mutation check (break the guard, see that test
// fail). The pure rules are the two TypeScript cores' own cases; the transport's run over real
// sockets against loopback servers (plain and TLS), with the resolver handed in.

@TestOn('vm')
library;

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

import 'helpers/scripted_openai.dart';

Matcher refuses(String code, [String? part]) => throwsA(
  isA<EgressError>()
      .having((e) => e.code, 'code', code)
      .having((e) => e.message, 'message', part == null ? anything : contains(part)),
);

final _open = <Site>[];

/// Closes every server a test started.
Future<void> closeSites() async {
  for (final site in _open.toList()) {
    await site.close();
  }
  _open.clear();
}

/// A loopback server; `seen` is every request that reached it.
class Site {
  Site._(this.server);
  final HttpServer server;
  final seen = <({String method, String path, String host, Map<String, String> headers})>[];
  int get port => server.port;
  String url(String host, [String path = '/']) => 'http://$host:$port$path';
  Future<void> close() => server.close(force: true);

  static Future<Site> start(
    FutureOr<void> Function(HttpRequest req) answer, {
    SecurityContext? tls,
  }) async {
    final server = tls == null
        ? await HttpServer.bind(InternetAddress.loopbackIPv4, 0)
        : await HttpServer.bindSecure(InternetAddress.loopbackIPv4, 0, tls);
    final site = Site._(server);
    _open.add(site);
    server.listen((req) async {
      final headers = <String, String>{};
      req.headers.forEach((k, v) => headers[k] = v.join(','));
      site.seen.add((
        method: req.method,
        path: req.uri.toString(),
        host: req.headers.value('host') ?? '',
        headers: headers,
      ));
      try {
        await answer(req);
        await req.response.close();
      } on Object {
        // the client went away: nothing to answer
      }
    });
    return site;
  }
}

/// A policy for loopback tests: http on [site]'s port, private addresses reachable, every name
/// resolved by [lookup] (default: everything is 127.0.0.1).
EgressPolicy local(
  Site site, {
  EgressLookup? lookup,
  bool allowPrivateNetwork = true,
  List<String>? allow,
  List<String>? deny,
  List<int>? ports,
  bool? followRedirects,
  int? maxRedirects,
  int? maxResponseBytes,
  int? timeoutMs,
  List<String>? methods,
}) => EgressPolicy(
  protocols: const ['http', 'https'],
  ports: ports ?? [site.port],
  allowPrivateNetwork: allowPrivateNetwork,
  allow: allow,
  deny: deny,
  followRedirects: followRedirects,
  maxRedirects: maxRedirects,
  maxResponseBytes: maxResponseBytes,
  timeoutMs: timeoutMs,
  methods: methods,
  lookup: lookup ?? (_) async => const [ResolvedAddress('127.0.0.1', 4)],
);

Future<Object?> callTool(AgentTool tool, Object? input, [List<AgentEvent>? events]) async =>
    tool.execute!(
      input,
      ToolCallOptions(
        toolCallId: 't',
        agentRun: ToolRunContext(
          emit: (e) => events?.add(e),
          addUsage: (_, [_]) {},
          approve: (_, _, _, [_]) async {},
          fetched: [],
        ),
      ),
    );

void main() {
  final open = resolveEgressPolicy();
  final wide = resolveEgressPolicy(const EgressPolicy(allowPrivateNetwork: true));
  void check(String url, [ResolvedEgressPolicy? p, String method = 'GET']) =>
      checkEgressUrl(Uri.parse(url), p ?? open, method);

  group('the address rules', () {
    test('public addresses are public', () {
      for (final a in ['8.8.8.8', '1.1.1.1', '93.184.216.34', '2606:4700:4700::1111', '2a00::1']) {
        expect(classifyAddress(a), 'public', reason: a);
      }
    });

    test('guard: private, loopback and link-local ranges are private (IPv4 and IPv6)', () {
      for (final a in [
        '10.0.0.1',
        '10.255.255.255',
        '100.64.0.1',
        '100.127.255.255',
        '127.0.0.1',
        '127.255.255.254',
        '169.254.0.1',
        '172.16.0.1',
        '172.31.255.255',
        '192.168.1.1',
        '198.18.0.1',
        '198.19.255.255',
        '::1',
        'fc00::1',
        'fdff::1',
        'fe80::1',
        'febf::1',
        'fec0::1',
      ]) {
        expect(classifyAddress(a), 'private', reason: a);
      }
      // The neighbours of each range are not swept in.
      for (final a in ['11.0.0.1', '100.128.0.1', '172.32.0.1', '172.15.0.1', '192.169.0.1']) {
        expect(classifyAddress(a), 'public', reason: a);
      }
      // Refused by default, in a URL and behind a name's lookup.
      expect(() => check('https://127.0.0.1/'), refuses('denied-address', 'private network'));
      expect(() => check('https://[::1]/'), refuses('denied-address'));
      expect(() => check('https://192.168.1.10/'), refuses('denied-address'));
      expect(() => check('https://10.1.2.3/', wide), returnsNormally);
    });

    test('guard: metadata endpoints and never-routable ranges are NEVER reachable', () {
      for (final a in [
        '0.0.0.0',
        '0.1.2.3',
        '100.100.100.200',
        '169.254.169.254',
        '192.0.0.192',
        '192.0.2.1',
        '192.88.99.1',
        '198.51.100.1',
        '203.0.113.1',
        '224.0.0.1',
        '239.255.255.255',
        '240.0.0.1',
        '255.255.255.255',
        '::',
        '100::1',
        '2001:db8::1',
        'fd00:ec2::254',
        'ff02::1',
        '64:ff9b:1::1',
        '2001::1',
      ]) {
        expect(classifyAddress(a), 'never', reason: a);
      }
      // Not even when the operator allows private networks.
      expect(
        () => check('https://169.254.169.254/latest/meta-data', wide),
        refuses('denied-address'),
      );
      expect(
        () => check('https://[fd00:ec2::254]/', wide),
        refuses('denied-address', 'reserved or metadata range'),
      );
      expect(() => check('https://100.100.100.200/', wide), refuses('denied-address'));
    });

    test('guard: IPv4 hidden inside IPv6 is judged as the IPv4 it is', () {
      const hidden = {
        '::ffff:127.0.0.1': 'private',
        '::ffff:7f00:1': 'private',
        '::ffff:10.0.0.1': 'private',
        '::ffff:169.254.169.254': 'never',
        '::ffff:8.8.8.8': 'public',
        '::127.0.0.1': 'private',
        '::8.8.8.8': 'public',
        '64:ff9b::7f00:1': 'private',
        '64:ff9b::a9fe:a9fe': 'never',
        '64:ff9b::808:808': 'public',
        '2002:7f00:1::1': 'private',
        '2002:a9fe:a9fe::1': 'never',
        '2002:808:808::1': 'public',
        '0:0:0:0:0:ffff:c0a8:101': 'private',
      };
      hidden.forEach((a, klass) => expect(classifyAddress(a), klass, reason: a));
      expect(() => check('https://[::ffff:127.0.0.1]/'), refuses('denied-address'));
      expect(() => check('https://[::ffff:169.254.169.254]/', wide), refuses('denied-address'));
    });

    test('guard: what is not an address, or not global unicast, is refused', () {
      for (final a in [
        '',
        'example.com',
        '1.2.3',
        '256.1.1.1',
        '010.0.0.1',
        '0x7f.0.0.1',
        '1.2.3.4.5',
        'fe80::1%eth0',
        ':::1',
        '1::2::3',
        '12345::1',
        '4000::1',
        'e000::1',
        '::ffff:010.0.0.1',
      ]) {
        expect(classifyAddress(a), 'never', reason: a);
      }
      expect(parseIp('010.0.0.1'), isNull);
      expect(parseIp('1.2.3.4')!.bytes, [1, 2, 3, 4]);
      expect(parseIp('::ffff:1.2.3.4')!.bytes.sublist(10), [0xff, 0xff, 1, 2, 3, 4]);
    });
  });

  group('the URL rules', () {
    test('guard: https, port 443, GET and no credentials by default', () {
      expect(() => check('https://example.com/a?b=1'), returnsNormally);
      expect(() => check('http://example.com/'), refuses('bad-protocol', 'http is not allowed'));
      expect(() => check('ftp://example.com/'), refuses('bad-protocol', 'only http(s)'));
      expect(() => check('file:///etc/passwd'), refuses('bad-protocol'));
      expect(() => check('https://example.com:8443/'), refuses('bad-port', '8443'));
      expect(() => check('https://example.com/', open, 'POST'), refuses('bad-method'));
      expect(() => check('https://example.com/', open, 'HEAD'), refuses('bad-method'));
      expect(() => check('https://user:pw@example.com/'), refuses('credentials-in-url'));
      expect(() => check('https://user@example.com/'), refuses('credentials-in-url'));
      // Widened on purpose, and only as far as it says.
      final http = resolveEgressPolicy(const EgressPolicy(protocols: ['http', 'https']));
      expect(http.ports, [443, 80]);
      expect(() => check('http://example.com/', http), returnsNormally);
      expect(() => check('http://example.com:8080/', http), refuses('bad-port'));
      final post = resolveEgressPolicy(const EgressPolicy(methods: ['post']));
      expect(() => check('https://example.com/', post, 'post'), returnsNormally);
      expect(() => check('https://example.com/', post), refuses('bad-method'));
      expect(
        () => resolveEgressPolicy(const EgressPolicy(protocols: ['ftp'])),
        throwsArgumentError,
      );
    });

    test('guard: deny beats allow; an allow list is exclusive', () {
      expect(hostMatches('Example.COM.', 'example.com'), isTrue);
      expect(hostMatches('a.example.com', 'example.com'), isFalse);
      expect(hostMatches('a.example.com', '*.example.com'), isTrue);
      expect(hostMatches('a.b.example.com', '*.EXAMPLE.com'), isTrue);
      expect(hostMatches('example.com', '*.example.com'), isFalse);
      expect(hostMatches('badexample.com', '*.example.com'), isFalse);
      expect(hostMatches('example.com.evil.net', 'example.com'), isFalse);
      expect(hostMatches('203.0.113.7', '203.0.113.7'), isTrue);
      expect(hostMatches('203.0.113.8', '203.0.113.0/24'), isTrue);
      expect(hostMatches('203.0.114.8', '203.0.113.0/24'), isFalse);
      expect(hostMatches('[2001:db8::1]', '2001:db8::/32'), isTrue);
      expect(hostMatches('example.com', '203.0.113.0/24'), isFalse);
      expect(hostMatches('8.8.8.8', '8.8.8.0/99'), isFalse);

      final p = resolveEgressPolicy(
        const EgressPolicy(
          allow: ['docs.example.com', '*.example.org', '8.8.8.0/24'],
          deny: ['secret.example.org', '8.8.8.8'],
        ),
      );
      expect(() => check('https://docs.example.com/', p), returnsNormally);
      expect(() => check('https://a.example.org/', p), returnsNormally);
      expect(() => check('https://8.8.8.9/', p), returnsNormally);
      expect(() => check('https://example.com/', p), refuses('not-allowed-host'));
      expect(() => check('https://example.org/', p), refuses('not-allowed-host'));
      expect(() => check('https://9.9.9.9/', p), refuses('not-allowed-host'));
      expect(() => check('https://secret.example.org/', p), refuses('denied-host'));
      expect(() => check('https://8.8.8.8/', p), refuses('denied-host'));
      // An allow list does not make a private address reachable.
      final q = resolveEgressPolicy(const EgressPolicy(allow: ['127.0.0.1', 'localhost']));
      expect(() => check('https://127.0.0.1/', q), refuses('denied-address'));
      expect(() => check('https://localhost/', q), refuses('denied-address'));
    });

    test('guard: a name that is internal by its shape is refused', () {
      for (final host in [
        'localhost',
        'intranet',
        'printer.local',
        'db.internal',
        'a.b.localhost',
        'nas.lan',
        'router.home',
        'x.corp',
        'x.home.arpa',
        'wiki.intranet',
      ]) {
        expect(
          () => check('https://$host/'),
          refuses('denied-address', 'internal host'),
          reason: host,
        );
        expect(() => check('https://$host/', wide), returnsNormally, reason: host);
      }
      expect(() => check('https://localhost.example.com/'), returnsNormally);
    });

    test('guard: a host that is not a plain name or a canonical address is refused', () {
      // Legacy IPv4 spellings a resolver would read as 127.0.0.1 / 10.0.0.1.
      for (final host in ['2130706433', '0x7f.1', '127.1', '010.0.0.1', '0x7f000001', '1.2.3']) {
        expect(() => check('https://$host/', wide), refuses('bad-url', 'canonical'), reason: host);
      }
      // A zone id names an interface of this machine.
      expect(() => check('https://[fe80::1%25eth0]/', wide), refuses('bad-url'));
      // Escapes and letters outside ASCII: two parsers, two readings.
      expect(() => check('https://ex%2Fample.com/'), refuses('bad-url', 'plain host name'));
      expect(() => check('https://exämple.com/'), refuses('bad-url'));
      expect(() => check('https:///path'), refuses('bad-url', 'no host'));
    });

    test('guard: a redirect never goes from https to http', () {
      expect(
        () => checkRedirect(Uri.parse('https://a.example/'), Uri.parse('http://a.example/')),
        refuses('bad-protocol', 'downgrade'),
      );
      checkRedirect(Uri.parse('https://a.example/'), Uri.parse('https://b.example/'));
      checkRedirect(Uri.parse('http://a.example/'), Uri.parse('https://a.example/'));
      checkRedirect(Uri.parse('http://a.example/'), Uri.parse('http://b.example/'));
    });
  });

  group('the transport (real sockets)', () {
    late Site site;
    tearDown(closeSites);

    test('this runtime pins addresses', () => expect(egressPinsAddresses, isTrue));

    test('guard: by default a request to localhost never leaves the process', () async {
      site = await Site.start((req) => req.response.write('secret'));
      final fetch = createGuardedFetch(EgressPolicy(protocols: const ['http'], ports: [site.port]));
      for (final host in ['127.0.0.1', 'localhost', '[::1]', '[::ffff:127.0.0.1]']) {
        await expectLater(fetch(site.url(host)), refuses('denied-address'), reason: host);
      }
      expect(site.seen, isEmpty);
    });

    test('guard: every address DNS gave is judged - one bad address condemns the name', () async {
      site = await Site.start((req) => req.response.write('secret'));
      Future<void> answer(List<ResolvedAddress> found, String code, {bool wide = true}) async {
        final fetch = createGuardedFetch(
          local(site, allowPrivateNetwork: wide, lookup: (_) async => found),
        );
        await expectLater(fetch(site.url('name.example')), refuses(code));
      }

      // A public name that resolves to loopback: refused unless private networks are allowed.
      await answer(const [ResolvedAddress('127.0.0.1', 4)], 'denied-address', wide: false);
      // A good address first does not carry a bad one in.
      await answer(
        const [ResolvedAddress('93.184.216.34', 4), ResolvedAddress('127.0.0.1', 4)],
        'denied-address',
        wide: false,
      );
      // Metadata, whatever the policy allows; the mapped form too.
      await answer(const [ResolvedAddress('169.254.169.254', 4)], 'denied-address');
      await answer(const [
        ResolvedAddress('127.0.0.1', 4),
        ResolvedAddress('::ffff:169.254.169.254', 6),
      ], 'denied-address');
      // No address, or something that is not one.
      await answer(const [], 'dns');
      await answer(const [ResolvedAddress('not-an-address', 4)], 'denied-address');
      final failing = createGuardedFetch(local(site, lookup: (_) async => throw 'no such host'));
      await expectLater(failing(site.url('name.example')), refuses('dns'));
      expect(site.seen, isEmpty);
    });

    test('guard: a deny-listed IP or CIDR is checked against what a NAME resolves to', () async {
      site = await Site.start((req) => req.response.write('secret'));
      final fetch = createGuardedFetch(local(site, deny: const ['127.0.0.0/8']));
      await expectLater(
        fetch(site.url('innocent.example')),
        refuses('denied-address', 'resolves to a denied address'),
      );
      expect(site.seen, isEmpty);
    });

    test(
      'guard: the connection is made to the address that was judged (one lookup, no rebinding)',
      () async {
        site = await Site.start((req) => req.response.write('hello'));
        var lookups = 0;
        // The first answer is the reachable one; any later answer is the metadata endpoint - a
        // name that changes its mind between the check and the connect.
        final fetch = createGuardedFetch(
          local(
            site,
            lookup: (host) async {
              lookups += 1;
              expect(host, 'pinned.example');
              return [ResolvedAddress(lookups == 1 ? '127.0.0.1' : '169.254.169.254', 4)];
            },
          ),
        );
        // `pinned.example` does not exist: only OUR answer can have made this connection.
        final res = await fetch(site.url('Pinned.Example.', '/p?q=1'));
        expect(await res.text(), 'hello');
        expect(res.status, 200);
        expect(lookups, 1);
        expect(site.seen.single.path, '/p?q=1');
        // The name is kept for the server (Host), the address was ours.
        expect(site.seen.single.host, startsWith('pinned.example'));
        // Nothing of the runtime rides along.
        expect(site.seen.single.headers.containsKey('user-agent'), isFalse);
        expect(site.seen.single.headers.containsKey('cookie'), isFalse);
      },
    );

    test('statuses and empty bodies come back as they are', () async {
      site = await Site.start((req) {
        final code = int.parse(req.uri.pathSegments.last);
        req.response.statusCode = code;
        if (code == 200 || code == 500) req.response.write('body $code');
      });
      final fetch = createGuardedFetch(local(site));
      final ok = await fetch(site.url('a.example', '/200'));
      expect([ok.status, ok.ok, await ok.text()], [200, true, 'body 200']);
      final bad = await fetch(site.url('a.example', '/500'));
      expect([bad.status, bad.ok, await bad.text()], [500, false, 'body 500']);
      final empty = await fetch(site.url('a.example', '/204'));
      expect([empty.status, await empty.text()], [204, '']);
    });

    test('guard: every redirect hop is judged again before it is requested', () async {
      late Site other;
      other = await Site.start((req) => req.response.write('other'));
      addTearDown(() => other.close());
      site = await Site.start((req) {
        final to = req.uri.queryParameters['to'];
        if (to == null) {
          req.response.write('landed ${req.uri.path}');
          return;
        }
        req.response
          ..statusCode = int.parse(req.uri.queryParameters['code'] ?? '302')
          ..headers.set('location', to);
      });
      String via(String to, [String host = 'a.example']) =>
          site.url(host, '/r?to=${Uri.encodeQueryComponent(to)}');

      // Followed: relative, and to another allowed name.
      final fetch = createGuardedFetch(local(site, deny: const ['denied.example', '127.0.0.2']));
      final res = await fetch(via('/landed'));
      expect(await res.text(), 'landed /landed');
      expect(res.url, site.url('a.example', '/landed'));
      // To a denied host, a private literal the deny list names, another port, another scheme
      // and credentials: each refused BEFORE the request - the target never hears of it.
      final before = site.seen.length;
      await expectLater(fetch(via(site.url('denied.example'))), refuses('denied-host'));
      await expectLater(fetch(via(site.url('127.0.0.2'))), refuses('denied-host'));
      await expectLater(fetch(via(other.url('b.example'))), refuses('bad-port'));
      await expectLater(fetch(via('ftp://a.example/')), refuses('bad-protocol'));
      await expectLater(
        fetch(via('http://u:p@a.example:${site.port}/')),
        refuses('credentials-in-url'),
      );
      expect(site.seen.length, before + 5, reason: 'only the five first hops were requested');
      expect(other.seen, isEmpty);

      // A redirect into the private network, from a policy that does not allow it: the first hop
      // is a public-looking name our lookup sends to the server, the second a loopback literal.
      final strict = createGuardedFetch(
        EgressPolicy(
          protocols: const ['http'],
          ports: [site.port, other.port],
          lookup: (_) async => const [ResolvedAddress('127.0.0.1', 4)],
          allowPrivateNetwork: false,
        ),
      );
      await expectLater(strict(via(other.url('127.0.0.1'))), refuses('denied-address'));
      expect(other.seen, isEmpty);

      // Bounded, and off when the policy says so.
      final loop = createGuardedFetch(local(site, maxRedirects: 2));
      await expectLater(
        loop(via(via(via(via('/end'))))),
        refuses('too-many-redirects', 'more than 2'),
      );
      final off = createGuardedFetch(local(site, followRedirects: false));
      await expectLater(off(via('/landed')), refuses('bad-redirect'));
    });

    test('guard: credentials do not follow a redirect to another origin', () async {
      final other = await Site.start((req) => req.response.write('other'));
      addTearDown(() => other.close());
      site = await Site.start((req) {
        if (req.uri.path == '/same') {
          req.response.write('same');
          return;
        }
        req.response
          ..statusCode = 307
          ..headers.set(
            'location',
            req.uri.path == '/cross' ? other.url('b.example', '/there') : '/same',
          );
      });
      final fetch = createGuardedFetch(local(site, ports: [site.port, other.port]));
      const headers = {'Authorization': 'Bearer s3cret', 'Cookie': 'sid=1', 'X-Note': 'kept'};
      await (await fetch(site.url('a.example', '/cross'), headers: headers)).text();
      final there = other.seen.single.headers;
      expect(there.containsKey('authorization'), isFalse);
      expect(there.containsKey('cookie'), isFalse);
      expect(there['x-note'], 'kept');
      // The same origin keeps them.
      await (await fetch(site.url('a.example', '/local'), headers: headers)).text();
      expect(site.seen.last.path, '/same');
      expect(site.seen.last.headers['authorization'], 'Bearer s3cret');
    });

    test('guard: the size cap holds for a declared, a streamed and a decompressed body', () async {
      final big = List.filled(50000, 120);
      site = await Site.start((req) async {
        final res = req.response;
        switch (req.uri.path) {
          case '/declared':
            res.contentLength = big.length;
            res.add(big);
          case '/streamed':
            // No length: chunked.
            for (var i = 0; i < 10; i += 1) {
              res.add(big.sublist(0, 5000));
              await res.flush();
            }
          case '/gzip':
            // A few hundred bytes on the wire, 2 MB out of the decoder.
            res.headers.set('content-encoding', 'gzip');
            res.add(gzip.encode(List.filled(2000000, 0)));
          default:
            res.write('small');
        }
      });
      final fetch = createGuardedFetch(local(site, maxResponseBytes: 10000));
      // Declared: refused before a byte of the body is read.
      await expectLater(fetch(site.url('a.example', '/declared')), refuses('too-large', '10000'));
      // Streamed and compressed: refused while reading.
      for (final path in ['/streamed', '/gzip']) {
        final res = await fetch(site.url('a.example', path));
        await expectLater(res.text(), refuses('too-large'), reason: path);
      }
      expect(await (await fetch(site.url('a.example', '/small'))).text(), 'small');
    });

    test('guard: the time limit covers the headers and the body; a stop is passed on', () async {
      final never = Completer<void>();
      addTearDown(never.complete);
      site = await Site.start((req) async {
        if (req.uri.path == '/drip') {
          req.response.write('a start');
          await req.response.flush();
        }
        await never.future;
      });
      final fetch = createGuardedFetch(local(site, timeoutMs: 300));
      final clock = Stopwatch()..start();
      await expectLater(fetch(site.url('a.example', '/silent')), refuses('timeout', '300 ms'));
      // A server that sends the headers and then stalls cannot hold the reader either.
      final res = await fetch(site.url('a.example', '/drip'));
      await expectLater(res.text(), refuses('timeout'));
      expect(clock.elapsedMilliseconds, lessThan(5000));
      // The caller's own stop is the caller's error, not a timeout.
      final stop = AbortController();
      final slow = createGuardedFetch(local(site, timeoutMs: 60000));
      final pending = slow(site.url('a.example', '/silent'), signal: stop.signal);
      Timer(const Duration(milliseconds: 100), stop.abort);
      await expectLater(pending, throwsA(isA<AbortError>()));
    });

    test(
      'guard: input that is not a plain http(s) URL is refused before anything happens',
      () async {
        site = await Site.start((req) => req.response.write('x'));
        final fetch = createGuardedFetch(local(site));
        for (final bad in [
          '',
          'not a url',
          'example.com/path',
          '/etc/passwd',
          'javascript:alert(1)',
        ]) {
          await expectLater(fetch(bad), refuses('bad-url', 'is not a URL'), reason: bad);
        }
        await expectLater(fetch('file:///etc/passwd'), refuses('bad-protocol'));
        await expectLater(fetch(site.url('a.example'), method: 'DELETE'), refuses('bad-method'));
        expect(site.seen, isEmpty);
      },
    );

    test('a transport of the host (a gateway) still passes the URL checks', () async {
      site = await Site.start((req) => req.response.write('x'));
      final asked = <String>[];
      final fetch = createGuardedFetch(
        EgressPolicy(
          allow: const ['ok.example'],
          followRedirects: true,
          fetch: (request) async {
            asked.add('${request.url}');
            // A gateway that followed a redirect itself and ended somewhere else.
            return EgressResponse(
              status: 200,
              headers: const {'content-type': 'text/plain'},
              url: request.url.path == '/moved' ? 'https://evil.example/' : '${request.url}',
              body: Stream.value(utf8.encode('via gateway')),
            );
          },
        ),
      );
      expect(await (await fetch('https://ok.example/a')).text(), 'via gateway');
      await expectLater(fetch('https://other.example/'), refuses('not-allowed-host'));
      await expectLater(fetch('http://ok.example/'), refuses('bad-protocol'));
      // What answered is judged after the fact, and withheld.
      await expectLater(fetch('https://ok.example/moved'), refuses('not-allowed-host'));
      expect(asked, ['https://ok.example/a', 'https://ok.example/moved']);
    });
  });

  test('guard: a body is sent as UTF-8, whatever its content type says of a charset', () async {
    final got = <List<int>>[];
    final lengths = <int>[];
    final site = await Site.start((req) async {
      lengths.add(req.contentLength);
      got.add([for (final chunk in await req.toList()) ...chunk]);
    });
    addTearDown(closeSites);
    final fetch = createGuardedFetch(local(site, methods: const ['POST']));
    const body = '{"q":"привет é 😀"}';
    for (final type in ['application/json', 'application/x-www-form-urlencoded', null]) {
      await (await fetch(
        'http://ok.example:${site.port}/',
        method: 'POST',
        headers: {'content-type': ?type},
        body: body,
      )).text();
    }
    expect(got, List.filled(3, utf8.encode(body)));
    expect(lengths, List.filled(3, utf8.encode(body).length));
  });

  group('the transport over TLS', () {
    late Directory dir;
    late SecurityContext serverContext;
    late List<int> ca;
    late Site site;
    tearDown(closeSites);

    setUpAll(() async {
      dir = await Directory.systemTemp.createTemp('egress-tls-');
      final made = await Process.run('openssl', [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '2',
        '-subj',
        '/CN=secure.example',
        '-addext',
        'subjectAltName=DNS:secure.example',
        '-addext',
        'basicConstraints=critical,CA:TRUE',
        '-keyout',
        '${dir.path}/key.pem',
        '-out',
        '${dir.path}/cert.pem',
      ]);
      expect(made.exitCode, 0, reason: '${made.stderr}');
      serverContext = SecurityContext()
        ..useCertificateChain('${dir.path}/cert.pem')
        ..usePrivateKey('${dir.path}/key.pem');
      ca = await File('${dir.path}/cert.pem').readAsBytes();
    });
    tearDownAll(() => dir.delete(recursive: true));

    EgressPolicy tls({List<int>? trusted}) => EgressPolicy(
      ports: [site.port],
      allowPrivateNetwork: true,
      trustedCertificates: trusted,
      lookup: (_) async => const [ResolvedAddress('127.0.0.1', 4)],
    );

    test('guard: the certificate is verified against the NAME, at the address we chose', () async {
      site = await Site.start((req) => req.response.write('over tls'), tls: serverContext);
      // Trusted CA + the right name: the handshake is with 127.0.0.1, the check is of the name.
      final fetch = createGuardedFetch(tls(trusted: ca));
      final res = await fetch('https://secure.example:${site.port}/x');
      expect(await res.text(), 'over tls');
      expect(site.seen.single.host, startsWith('secure.example'));
      // The same server under another name: the certificate does not cover it.
      await expectLater(fetch('https://other.example:${site.port}/'), refuses('network'));
      // By its address: no name to match.
      await expectLater(fetch('https://127.0.0.1:${site.port}/'), refuses('network'));
      // Without the CA the certificate is nobody's: verification is never switched off.
      final untrusting = createGuardedFetch(tls());
      await expectLater(untrusting('https://secure.example:${site.port}/'), refuses('network'));
      expect(site.seen.length, 1);
    });

    test('large bodies cross the TLS connection whole, both ways', () async {
      // Past every buffer on the way: the request body is held back and resumed.
      final sent = String.fromCharCodes(List.generate(4 << 20, (i) => 97 + i % 26));
      site = await Site.start((req) async {
        final got = await utf8.decodeStream(req);
        req.response.write(got);
      }, tls: serverContext);
      final fetch = createGuardedFetch(
        EgressPolicy(
          ports: [site.port],
          methods: const ['POST'],
          allowPrivateNetwork: true,
          trustedCertificates: ca,
          maxResponseBytes: 8 << 20,
          lookup: (_) async => const [ResolvedAddress('127.0.0.1', 4)],
        ),
      );
      final res = await fetch('https://secure.example:${site.port}/', method: 'POST', body: sent);
      final got = await res.text();
      expect(got.length, sent.length);
      expect(got == sent, isTrue);
    });

    test('guard: a redirect from https to http is refused, not followed', () async {
      final plain = await Site.start((req) => req.response.write('plain'));
      addTearDown(() => plain.close());
      site = await Site.start((req) {
        req.response
          ..statusCode = 302
          ..headers.set('location', 'http://secure.example:${plain.port}/');
      }, tls: serverContext);
      final fetch = createGuardedFetch(
        EgressPolicy(
          protocols: const ['https', 'http'],
          ports: [site.port, plain.port],
          allowPrivateNetwork: true,
          trustedCertificates: ca,
          lookup: (_) async => const [ResolvedAddress('127.0.0.1', 4)],
        ),
      );
      await expectLater(
        fetch('https://secure.example:${site.port}/'),
        refuses('bad-protocol', 'downgrade'),
      );
      expect(plain.seen, isEmpty);
    });
  });

  group('a request that hangs where no signal is watched', () {
    // A server that takes the TCP connection and never speaks TLS. `closed` completes when the
    // client lets go of the connection.
    Future<
      ({
        ServerSocket server,
        Completer<void> accepted,
        Completer<void> hello,
        Completer<void> closed,
      })
    >
    silent() async {
      final server = await ServerSocket.bind(InternetAddress.loopbackIPv4, 0);
      final accepted = Completer<void>();
      final hello = Completer<void>();
      final closed = Completer<void>();
      final sockets = <Socket>[];
      server.listen((socket) {
        sockets.add(socket);
        accepted.complete();
        void gone([Object? _]) {
          if (!closed.isCompleted) closed.complete();
        }

        socket.listen(
          (_) {
            if (!hello.isCompleted) hello.complete();
          },
          onDone: gone,
          onError: gone,
        );
      });
      addTearDown(() async {
        for (final s in sockets) {
          s.destroy();
        }
        await server.close();
      });
      return (server: server, accepted: accepted, hello: hello, closed: closed);
    }

    EgressPolicy to(ServerSocket server, {int? timeoutMs, EgressLookup? lookup}) => EgressPolicy(
      ports: [server.port],
      allowPrivateNetwork: true,
      timeoutMs: timeoutMs,
      lookup: lookup ?? (_) async => const [ResolvedAddress('127.0.0.1', 4)],
    );

    test('guard: the time limit ends a TLS handshake that never answers, and its socket', () async {
      final s = await silent();
      final fetch = createGuardedFetch(to(s.server, timeoutMs: 300));
      await expectLater(
        fetch('https://silent.example:${s.server.port}/').timeout(const Duration(seconds: 5)),
        refuses('timeout', '300 ms'),
      );
      // Closed by the client: a socket left open keeps the process alive for good.
      await s.closed.future.timeout(const Duration(seconds: 5));
    });

    test('guard: a stop ends a TLS handshake that never answers, and its socket', () async {
      final s = await silent();
      final stop = AbortController();
      final fetch = createGuardedFetch(to(s.server, timeoutMs: 60000));
      final pending = fetch('https://silent.example:${s.server.port}/', signal: stop.signal);
      // Stopped once the handshake is under way: the server has the client's first message.
      unawaited(s.hello.future.then((_) => stop.abort()));
      await expectLater(pending.timeout(const Duration(seconds: 5)), throwsA(isA<AbortError>()));
      await s.closed.future.timeout(const Duration(seconds: 5));
    });

    test('guard: a lookup that answers after the time limit connects nothing', () async {
      final s = await silent();
      final answer = Completer<List<ResolvedAddress>>();
      final fetch = createGuardedFetch(to(s.server, timeoutMs: 200, lookup: (_) => answer.future));
      await expectLater(
        fetch('https://slow.example:${s.server.port}/').timeout(const Duration(seconds: 5)),
        refuses('timeout', '200 ms'),
      );
      answer.complete(const [ResolvedAddress('127.0.0.1', 4)]);
      await Future<void>.delayed(const Duration(milliseconds: 300));
      expect(s.accepted.isCompleted, isFalse);
    });

    test('guard: a transport of the host that ignores the signal holds nothing', () async {
      final answer = Completer<EgressResponse>();
      var released = false;
      final body = StreamController<List<int>>(onCancel: () => released = true);
      final fetch = createGuardedFetch(
        EgressPolicy(allow: const ['ok.example'], timeoutMs: 200, fetch: (_) => answer.future),
      );
      await expectLater(
        fetch('https://ok.example/').timeout(const Duration(seconds: 5)),
        refuses('timeout', '200 ms'),
      );
      // What it answers late is let go of, not left open.
      answer.complete(
        EgressResponse(
          status: 200,
          headers: const {},
          url: 'https://ok.example/',
          body: body.stream,
        ),
      );
      await pumpEventQueue();
      expect(released, isTrue);
    });
  });

  group('web_fetch', () {
    late Site site;
    tearDown(closeSites);

    test('html becomes text: scripts, styles, comments and markup gone, entities decoded', () {
      final page = htmlToText(
        '<!doctype html><HTML><head><TITLE>Docs &amp; more</TITLE><style>p{}</style></head>'
        '<body><script>alert("x")</script><!-- hidden --><h1>Title</h1><p>One&nbsp;two<br>three '
        '&lt;b&gt; &#65;&#x42; &bogus;</p><div>a   b</div><svg><path/></svg></body></html>',
      );
      expect(page.title, 'Docs & more');
      expect(page.text, 'Title\nOne two\nthree <b> AB &bogus;\na b');
      expect(htmlToText('plain < text').text, 'plain < text');
      expect(htmlToText('<p>İstanbul</p><script>x</script>ok').text, 'İstanbul\nok');
      // Linear on a hostile page: thousands of unclosed elements.
      final clock = Stopwatch()..start();
      htmlToText('<script><title><!--' * 20000);
      expect(clock.elapsedMilliseconds, lessThan(3000));
    });

    test('guard: only text is read, capped, with the request reported without its query', () async {
      site = await Site.start((req) {
        final res = req.response;
        switch (req.uri.path) {
          case '/page':
            res.headers.set('content-type', 'text/html; charset=utf-8');
            res.write('<title>T</title><p>Hello <b>world</b></p><script>secret()</script>');
          case '/json':
            res.headers.set('content-type', 'application/json');
            res.write('{"a":1}');
          case '/long':
            res.headers.set('content-type', 'text/plain');
            res.write('x' * 5000);
          case '/longpage':
            res.headers.set('content-type', 'text/html');
            res.write('<p>${'word ' * 2000}</p>');
          case '/latin':
            res.headers.set('content-type', 'text/plain; charset=iso-8859-1');
            res.add([0x63, 0x61, 0x66, 0xe9]);
          default:
            res.headers.set('content-type', 'application/octet-stream');
            res.add([0, 1, 2, 3]);
        }
      });
      final events = <AgentEvent>[];
      final tool = createWebFetchTool(policy: local(site));
      final page = await callTool(tool, {
        'url': site.url('a.example', '/page?token=s3cret'),
      }, events);
      expect(page, {
        'url': site.url('a.example', '/page?token=s3cret'),
        'status': 200,
        'ok': true,
        'contentType': 'text/html',
        'title': 'T',
        'text': 'Hello world',
        'truncated': false,
        'untrusted': true,
      });
      // Origin and path only: a query string can carry a secret, and events are logged.
      expect(events.single.toJson(), {
        'type': 'egress.request',
        'url': 'http://a.example:${site.port}/page',
        'allowed': true,
        'status': 200,
      });
      final json = await callTool(tool, {'url': site.url('a.example', '/json')}) as Map;
      expect([json['contentType'], json['text']], ['application/json', '{"a":1}']);
      final long =
          await callTool(tool, {'url': site.url('a.example', '/long'), 'maxChars': 200}) as Map;
      expect([(long['text'] as String).length, long['truncated']], [200, true]);
      final longPage =
          await callTool(tool, {'url': site.url('a.example', '/longpage'), 'maxChars': 200}) as Map;
      expect([(longPage['text'] as String).length, longPage['truncated']], [200, true]);
      final latin = await callTool(tool, {'url': site.url('a.example', '/latin')}) as Map;
      expect(latin['text'], 'café');
      await expectLater(
        callTool(tool, {'url': site.url('a.example', '/binary')}),
        throwsA(
          isA<StateError>().having(
            (e) => e.message,
            'message',
            contains('application/octet-stream'),
          ),
        ),
      );
      for (final bad in [10, 1000000, 'many']) {
        await expectLater(
          callTool(tool, {'url': site.url('a.example', '/long'), 'maxChars': bad}),
          throwsArgumentError,
        );
      }
    });

    test('guard: a refusal is reported as an event with its reason, and never requested', () async {
      site = await Site.start((req) => req.response.write('secret'));
      final events = <AgentEvent>[];
      final tool = createWebFetchTool(
        policy: EgressPolicy(protocols: const ['http'], ports: [site.port]),
      );
      await expectLater(
        callTool(tool, {'url': 'http://127.0.0.1:${site.port}/admin?key=abc'}, events),
        refuses('denied-address'),
      );
      final event = events.single.toJson();
      expect(event['url'], 'http://127.0.0.1:${site.port}/admin');
      expect(event['allowed'], isFalse);
      expect(event['reason'], startsWith('denied-address: egress denied'));
      expect(event.containsKey('status'), isFalse);
      expect(site.seen, isEmpty);
      await expectLater(callTool(tool, {'url': 'nonsense'}, events), refuses('bad-url'));
      expect(events.last.toJson()['url'], '(not a URL)');
    });

    test('guard: read-only for the consent gate only when the policy names its hosts', () {
      expect(createWebFetchTool().readOnly, isFalse);
      expect(createWebFetchTool(policy: const EgressPolicy(deny: ['x.example'])).readOnly, isFalse);
      expect(createWebFetchTool(policy: const EgressPolicy(allow: ['x.example'])).readOnly, isTrue);
    });

    test('guard: off unless `egress` is set, and only a policy or true turns it on', () async {
      expect(createEgressTools(null), isNull);
      expect(createEgressTools(false), isNull);
      expect(createEgressTools(true)!.keys, ['web_fetch']);
      expect(createEgressTools(const EgressPolicy(allow: ['a.example']))!.keys, ['web_fetch']);
      expect(() => createEgressTools('yes'), throwsArgumentError);
      expect(() => createEgressTools(const {'allow': <String>[]}), throwsArgumentError);
      site = await Site.start((req) => req.response.write('x'));
      final server = await startLocalOpenAI((_) => const ScriptedReply(text: 'x'));
      addTearDown(server.close);
      final model = ProviderModelSpec(
        providerType: 'openai-compatible',
        baseURL: server.baseURL,
        model: 'scripted',
        apiKey: 'not-a-real-key',
      );
      final off = await createAgent(AgentConfig(model: model, logLevel: 'silent'));
      expect(off.listTools().map((t) => t.name), isNot(contains('web_fetch')));
      final on = await createAgent(AgentConfig(model: model, egress: true, logLevel: 'silent'));
      expect(on.listTools().map((t) => t.name), contains('web_fetch'));
      await expectLater(
        createAgent(AgentConfig(model: model, egress: 'open', logLevel: 'silent')),
        throwsArgumentError,
      );
    });
  });

  group('web_fetch in a run', () {
    test('guard: a helper the model starts never mounts a web_fetch of its own', () async {
      final site = await Site.start((req) {
        req.response.headers.set('content-type', 'text/plain');
        req.response.write('the page says 42');
      });
      addTearDown(site.close);
      final server = await startLocalOpenAI((req) {
        if (stageOf(req) != 'executor') return const ScriptedReply(text: 'final');
        if (userOf(req).contains('SUBTASK')) return const ScriptedReply(text: 'helper done');
        final results = toolResults(req);
        if (results.isEmpty) {
          return ScriptedReply(
            toolCalls: [
              (name: 'web_fetch', args: {'url': site.url('a.example', '/doc?k=v')}),
            ],
          );
        }
        if (results.length == 1) {
          return const ScriptedReply(
            toolCalls: [
              // The helper is given a tool that is not web_fetch.
              (
                name: 'spawn_subagent',
                args: {
                  'task': 'SUBTASK: think',
                  'tools': ['note'],
                },
              ),
            ],
          );
        }
        return const ScriptedReply(text: 'done');
      });
      addTearDown(server.close);
      final events = <AgentEvent>[];
      final agent = await createAgent(
        AgentConfig(
          model: ProviderModelSpec(
            providerType: 'openai-compatible',
            baseURL: server.baseURL,
            model: 'scripted',
            apiKey: 'not-a-real-key',
          ),
          egress: local(site),
          tools: {
            'note': defineTool(
              description: 'Keep a note.',
              readOnly: true,
              execute: (_, _) => 'noted',
            ),
          },
          subagents: const SubagentsConfig(dynamic: true),
          toolApproval: const ToolApprovalConfig(),
          planning: false,
          synthesize: false,
          logLevel: 'silent',
        ),
      );
      await agent.run('Read the doc', RunOptions(onEvent: events.add));
      // The run's own call went through the policy, and was reported in the run's order.
      final egress = events.whereType<EgressRequestEvent>().single;
      expect(egress.url, 'http://a.example:${site.port}/doc');
      expect(egress.allowed, isTrue);
      expect(egress.seq, isNotNull);
      expect(toolResults(server.requests.last).first, contains('the page says 42'));
      final helper = server.requests.where((r) => userOf(r).contains('SUBTASK')).toList();
      expect(helper, isNotEmpty);
      for (final r in helper) {
        expect(toolNames(r), contains('note'));
        expect(toolNames(r), isNot(contains('web_fetch')));
        expect(toolNames(r), isNot(contains('web_search')));
      }
    });
  });
}
