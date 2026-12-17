// The page context's collectors on a fake page (agent-web-ui's `tests/page-context.test.ts`,
// ported), the host page around an iframe (`FramePageContextReceiver`), and the collector's
// merge, filters and cap. Every collector is a switch, all OFF by default; each rule that keeps
// something private or out (a secret field's value, the query of an address, a message from
// another window or origin) is a guard: a test each, mutation-checked.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';

PageContextElement el(
  String tag, {
  Map<String, String> attrs = const {},
  String? text,
  String? type,
  Object? value,
  String? label,
  bool? editable,
}) => PageContextElement(
  tagName: tag.toUpperCase(),
  attributes: attrs,
  textContent: text,
  type: type,
  value: value,
  labelText: label,
  isContentEditable: editable,
);

final page = PageContextEnv(
  href: 'https://shop.test/cart/checkout?token=SECRET#pay',
  pathname: '/cart/checkout',
  title: '  Checkout\n — Shop ',
  referrer: 'https://mail.test/inbox?session=SECRET',
  lang: 'de-AT',
  selection: '  selected words  ',
  innerWidth: 390,
  innerHeight: 1000,
  scrollY: 1000,
  scrollHeight: 3000,
  timeZone: 'Europe/Vienna',
  prefersDark: true,
  coarsePointer: true,
  screenWidth: 390,
  now: DateTime(2026, 12, 17, 10, 5),
);

/// A platform over a fixed environment, counting its reads.
class FakePlatform extends PageContextPlatform {
  FakePlatform([this.env = const PageContextEnv()]);
  PageContextEnv env;
  var reads = 0;
  FakeFrame? frame;
  var disposed = false;

  @override
  PageContextEnv read(PageContextCollect collect) {
    reads++;
    return env;
  }

  @override
  PageContextFrameLink? openFrame(PageContextFrame f) => frame = FakeFrame(f);

  @override
  void dispose() => disposed = true;
}

class FakeFrame implements PageContextFrameLink {
  FakeFrame(PageContextFrame f) : receiver = FramePageContextReceiver(f);
  final FramePageContextReceiver receiver;
  var requests = 0;
  var disposed = false;
  @override
  Map<String, Object?>? get latest => receiver.latest;
  @override
  Future<void> request(Duration timeout) async => requests++;
  @override
  void dispose() => disposed = true;
}

Future<Map<String, Object?>?> collectWith(
  PageContextOptions o, [
  PageContextEnv? env,
  bool ask = false,
]) => PageContextCollector(() => o, platform: FakePlatform(env ?? page)).collect(ask: ask);

Map<String, String> focusOf(PageContextElement e, [bool values = false]) =>
    focusEntries(e, includeValues: values);

void main() {
  group('off by default', () {
    test(
      'guard: no options, no switch on, every switch false = nothing, not even a read',
      () async {
        for (final o in <PageContextOptions?>[
          null,
          const PageContextOptions(),
          const PageContextOptions(collect: PageContextCollect(url: false, title: false)),
        ]) {
          expect(pageContextOff(o), isTrue);
          final p = FakePlatform(page);
          final c = PageContextCollector(() => o, platform: p);
          expect(await c.collect(ask: true), isNull);
          expect(c.preview(), isNull);
          expect(p.reads, 0, reason: 'the page was not read at all');
          expect(p.frame, isNull, reason: 'no frame listened to');
        }
      },
    );

    test('guard: the names switch on only what they name; never a field value', () {
      final c = PageContextCollect.fromNames('path, title focus bogus focusValues');
      expect(c.path && c.title && c.focus, isTrue);
      expect(c.url || c.selection || c.language || c.time, isFalse);
      expect(c.focusValues, isFalse, reason: 'a field value is code only');
      expect(PageContextCollect.fromNames('').none, isTrue);
    });
  });

  test('each collector is its own switch', () async {
    Future<Map<String, Object?>?> one(PageContextCollect c) =>
        collectWith(PageContextOptions(collect: c));
    expect(await one(const PageContextCollect(title: true)), {'title': 'Checkout — Shop'});
    expect(await one(const PageContextCollect(path: true)), {'path': '/cart/checkout'});
    expect(await one(const PageContextCollect(language: true)), {'language': 'de-AT'});
    expect(await one(const PageContextCollect(viewport: true)), {'viewport': '390x1000'});
    expect(await one(const PageContextCollect(scroll: true)), {'scroll': '50% (1000px)'});
    expect(await one(const PageContextCollect(colorScheme: true)), {'colorScheme': 'dark'});
    expect(await one(const PageContextCollect(device: true)), {'device': 'phone'});
    final time = await one(const PageContextCollect(time: true));
    expect(time?['timeZone'], 'Europe/Vienna');
    expect('${time?['localTime']}', matches(RegExp(r'^\d{4}-\d\d-\d\dT\d\d:\d\d[+-]\d\d:\d\d$')));
  });

  test('guard address: url and referrer lose their query and fragment', () async {
    final got = await collectWith(
      const PageContextOptions(collect: PageContextCollect(url: true, referrer: true)),
    );
    expect(got, {'url': 'https://shop.test/cart/checkout', 'referrer': 'https://mail.test/inbox'});
    expect('$got', isNot(contains('SECRET')));
    expect(addressWithoutQuery('javascript:alert(1)'), isNull);
    expect(addressWithoutQuery('not a url'), isNull);
    expect(addressWithoutQuery('file:///etc/passwd'), isNull);
  });

  group('focus', () {
    test('role, accessible name and type; nothing for the body', () {
      expect(focusOf(el('button', attrs: {'aria-label': 'Pay now'}, text: 'x')), {
        'focus.role': 'button',
        'focus.label': 'Pay now',
        'focus.type': 'button',
      });
      expect(focusOf(el('input', type: 'email', value: 'a@b.test', label: 'E-mail')), {
        'focus.role': 'textbox',
        'focus.label': 'E-mail',
        'focus.type': 'input:email',
      });
      expect(focusOf(el('body')), isEmpty);
    });

    test('guard focus value: only with includeValues', () {
      final field = el('input', attrs: {'placeholder': 'Search'}, type: 'text', value: 'my query');
      expect(focusOf(field)['focus.value'], isNull);
      expect(focusOf(field, true)['focus.value'], 'my query');
    });

    test('guard focus value: a field never names itself by its own value', () {
      final field = el('textarea', value: 'private draft', text: 'private draft');
      expect(focusOf(field)['focus.label'], isNull);
      expect('${focusOf(field)}', isNot(contains('private')));
    });

    for (final (name, field) in [
      (
        'contenteditable',
        el('div', attrs: {'contenteditable': 'true'}, editable: true, text: 'my private draft'),
      ),
      ('a node inside a contenteditable', el('p', editable: true, text: 'my private draft')),
      ('contenteditable=""', el('div', attrs: {'contenteditable': ''}, text: 'my private draft')),
      ('role=textbox', el('div', attrs: {'role': 'textbox'}, text: 'my private draft')),
      ('role=searchbox', el('div', attrs: {'role': 'searchbox'}, text: 'my private draft')),
      ('role=combobox', el('div', attrs: {'role': 'combobox'}, text: 'my private draft')),
      ('role=spinbutton', el('div', attrs: {'role': 'spinbutton'}, text: 'my private draft')),
    ]) {
      test('guard focus: a $name is a field - its text never its label', () {
        expect(isEditableElement(field), isTrue);
        final off = focusOf(field);
        expect(off['focus.label'], isNull);
        expect('$off', isNot(contains('private')));
        expect(focusOf(field, true)['focus.value'], 'my private draft');
      });
    }

    test('guard focus: an editable region is named by its accessible name only', () {
      final field = el(
        'div',
        attrs: {'contenteditable': 'true', 'aria-label': 'Reply'},
        editable: true,
        text: 'my private draft',
      );
      expect(focusOf(field), {
        'focus.role': 'textbox',
        'focus.label': 'Reply',
        'focus.type': 'div',
      });
      expect(isEditableElement(el('div', attrs: {'contenteditable': 'false'})), isFalse);
      expect(focusOf(el('button', text: 'Pay now'))['focus.label'], 'Pay now');
    });

    test('guard focus: a secret editable region never gives its value', () {
      final field = el(
        'div',
        attrs: {'role': 'textbox', 'autocomplete': 'one-time-code'},
        text: '123456',
      );
      expect('${focusOf(field, true)}', isNot(contains('123456')));
    });

    for (final (name, field) in [
      ('password', el('input', type: 'password', value: 'hunter2')),
      ('PASSWORD (case)', el('input', type: 'PASSWORD', value: 'hunter2')),
      ('hidden', el('input', type: 'hidden', value: 'hunter2')),
      (
        'cc-number',
        el('input', attrs: {'autocomplete': 'cc-number'}, type: 'text', value: 'hunter2'),
      ),
      (
        'cc-csc in a list',
        el('input', attrs: {'autocomplete': 'billing cc-csc'}, type: 'text', value: 'hunter2'),
      ),
      (
        'one-time-code',
        el('input', attrs: {'autocomplete': 'one-time-code'}, type: 'text', value: 'hunter2'),
      ),
      (
        'current-password',
        el('input', attrs: {'autocomplete': 'current-password'}, type: 'text', value: 'hunter2'),
      ),
      (
        'new-password',
        el('input', attrs: {'autocomplete': 'new-password'}, type: 'text', value: 'hunter2'),
      ),
    ]) {
      test('guard focus value: never for a $name field, even with includeValues', () {
        expect(isSecretField(field), isTrue);
        final got = focusOf(field, true);
        expect(got['focus.value'], isNull);
        expect('$got', isNot(contains('hunter2')));
      });
    }

    test('focus value: capped', () {
      final field = el('input', type: 'text', value: 'v' * (pageContextValueMax * 2));
      expect(focusOf(field, true)['focus.value']!.length, pageContextValueMax);
    });

    test('focus through the collector: values only with focusValues', () async {
      final env = PageContextEnv(
        activeElement: el('input', type: 'search', value: 'shoes'),
      );
      final off = await collectWith(
        const PageContextOptions(collect: PageContextCollect(focus: true)),
        env,
      );
      expect(off?['focus.value'], isNull);
      final on = await collectWith(
        const PageContextOptions(collect: PageContextCollect(focus: true, focusValues: true)),
        env,
      );
      expect(on?['focus.value'], 'shoes');
    });
  });

  test('guard selection: trimmed and capped (default and maxChars)', () async {
    final long = PageContextEnv(selection: 's' * 5000);
    final got = await collectWith(
      const PageContextOptions(collect: PageContextCollect(selection: true)),
      long,
    );
    expect('${got?['selection']}'.length, pageContextSelectionMax);
    final small = await collectWith(
      const PageContextOptions(collect: PageContextCollect(selection: true, selectionMaxChars: 10)),
      long,
    );
    expect('${small?['selection']}'.length, 10);
    expect(
      await collectWith(const PageContextOptions(collect: PageContextCollect(selection: true))),
      {'selection': 'selected words'},
    );
  });

  test('headings: only those in view', () async {
    final env = PageContextEnv(
      innerHeight: 1000,
      headings: const [
        PageContextHeading('Above', top: -100, bottom: -80),
        PageContextHeading('Providers', top: 10, bottom: 30),
        PageContextHeading('Keys', top: 500, bottom: 520),
        PageContextHeading('Below', top: 2000, bottom: 2020),
      ],
    );
    expect(
      await collectWith(const PageContextOptions(collect: PageContextCollect(headings: true)), env),
      {'headings': 'Providers / Keys'},
    );
  });

  test('extra merges on top; include / exclude; non-flat extra values dropped', () async {
    final got = await collectWith(
      PageContextOptions(
        collect: const PageContextCollect(title: true, path: true),
        extra: () => {'title': 'Host title', 'plan': 'pro', 'n': 3, 'obj': <String, Object?>{}},
        exclude: const ['path'],
      ),
    );
    expect(got, {'title': 'Host title', 'plan': 'pro', 'n': 3});
    expect(
      await collectWith(
        const PageContextOptions(
          collect: PageContextCollect(title: true, path: true),
          include: ['path'],
        ),
      ),
      {'path': '/cart/checkout'},
    );
    expect(
      await collectWith(
        PageContextOptions(
          collect: const PageContextCollect(path: true),
          extra: () => throw StateError('host bug'),
        ),
      ),
      {'path': '/cart/checkout'},
    );
  });

  test('a host app\'s own entries alone (any platform): the page is never read', () async {
    final p = FakePlatform(page);
    final c = PageContextCollector(
      () => PageContextOptions(extra: () => {'screen': 'Orders', 'orderId': 42}),
      platform: p,
    );
    expect(await c.collect(ask: true), {'screen': 'Orders', 'orderId': 42});
    expect(c.preview(), {'screen': 'Orders', 'orderId': 42});
    expect(p.reads, 0);
  });

  test('guard cap: keys and values together within maxChars', () async {
    int total(Map<String, Object?> m) =>
        m.entries.fold(0, (n, e) => n + e.key.length + 2 + '${e.value}'.length);
    final capped = capPageContext({'a': 'x' * 100, 'b': 'y' * 100}, 50);
    expect(total(capped), lessThanOrEqualTo(50));
    expect(capped.keys, ['a']);
    final got = await collectWith(
      const PageContextOptions(collect: PageContextCollect(url: true, title: true), maxChars: 20),
    );
    expect(total(got ?? {}), lessThanOrEqualTo(20));
  });

  test('rows: every entry as text', () {
    expect(pageContextRows({'title': 'A', 'n': 3, 'ok': true, 'none': null}), [
      (key: 'title', value: 'A'),
      (key: 'n', value: '3'),
      (key: 'ok', value: 'true'),
      (key: 'none', value: ''),
    ]);
  });

  test('dispose: the platform and the frame let go; nothing is read after', () async {
    final p = FakePlatform(page);
    final frame = PageContextFrame(allowedOrigins: ['https://host.test']);
    final c = PageContextCollector(
      () => PageContextOptions(collect: const PageContextCollect(title: true), frame: frame),
      platform: p,
    )..start();
    expect(p.frame, isNotNull, reason: 'start listens at once');
    c.dispose();
    expect(p.disposed, isTrue);
    expect(p.frame!.disposed, isTrue);
    expect(c.preview(), isNull);
    expect(await c.collect(ask: true), isNull);
  });

  group('the host page around an iframe', () {
    final frame = PageContextFrame(
      allowedOrigins: ['https://Host.test:443/', 'http://localhost:5173'],
    );
    Map<String, Object?> msg(Object? context, {Object? type, Object? version, String? id}) => {
      'type': type ?? pageContextFrameMessageType,
      'version': version ?? 1,
      'context': context,
      'id': ?id,
    };

    test('origins are normalised and kept exactly', () {
      expect(frame.allowedOrigins, ['https://host.test', 'http://localhost:5173']);
    });

    for (final bad in [
      '*',
      'null',
      'https://*.host.test',
      'http://host.test',
      'https://host.test/path',
      'https://host.test?x=1',
      'https://user@host.test',
      'ftp://host.test',
      'host.test',
      '',
    ]) {
      test('guard origin: "$bad" is refused at once', () {
        expect(() => PageContextFrame(allowedOrigins: [bad]), throwsArgumentError);
      });
    }

    test('guard origin: an empty allow-list is refused', () {
      expect(() => PageContextFrame(allowedOrigins: const []), throwsArgumentError);
    });

    test('a message of the parent from an allowed origin is kept', () {
      final r = FramePageContextReceiver(frame);
      expect(
        r.accept(
          fromParent: true,
          origin: 'https://host.test',
          data: msg({'path': '/orders', 'n': 2, 'ok': true, 'none': null}, id: 'r1'),
        ),
        isTrue,
      );
      expect(r.latest, {'path': '/orders', 'n': 2, 'ok': true, 'none': null});
      expect(r.lastId, 'r1');
    });

    test('guard frame: a message not from the parent window changes nothing', () {
      final r = FramePageContextReceiver(frame);
      expect(
        r.accept(fromParent: false, origin: 'https://host.test', data: msg({'path': '/x'})),
        isFalse,
      );
      expect(r.latest, isNull);
    });

    for (final origin in [
      'https://evil.test',
      'https://host.test.evil.test',
      'http://host.test',
      'https://host.test:8443',
      'null',
      '',
    ]) {
      test('guard frame: a message from "$origin" changes nothing', () {
        final r = FramePageContextReceiver(frame);
        r.accept(fromParent: true, origin: 'https://host.test', data: msg({'path': '/kept'}));
        expect(r.accept(fromParent: true, origin: origin, data: msg({'path': '/x'})), isFalse);
        expect(r.latest, {'path': '/kept'});
      });
    }

    test('guard frame: another type or version, or not a map, changes nothing', () {
      final r = FramePageContextReceiver(frame);
      for (final data in [
        msg({'path': '/x'}, type: 'other'),
        msg({'path': '/x'}, type: pageContextFrameRequestType),
        msg({'path': '/x'}, version: 2),
        msg({'path': '/x'}, version: '1'),
        msg('path=/x'),
        msg(['path']),
        'dd-agent:page-context',
        null,
      ]) {
        expect(r.accept(fromParent: true, origin: 'https://host.test', data: data), isFalse);
      }
      expect(r.latest, isNull);
    });

    test('guard frame: only flat values of string keys, capped', () {
      final r = FramePageContextReceiver(frame);
      r.accept(
        fromParent: true,
        origin: 'https://host.test',
        data: msg({
          'ok': 'x' * 10000,
          'nested': {'a': 1},
          'list': [1],
          'nan': double.nan,
          'inf': double.infinity,
          1: 'number key',
          'k' * 65: 'long key',
          for (var i = 0; i < 300; i++) 'e$i': i,
        }),
      );
      final got = r.latest!;
      expect('${got['ok']}'.length, 4000);
      expect(got.keys, isNot(contains('nested')));
      expect(got.keys, isNot(contains('list')));
      expect(got.keys, isNot(contains('nan')));
      expect(got.keys, isNot(contains('inf')));
      expect(got.keys, isNot(contains('k' * 65)));
      expect(got.length, 128);
    });

    test('the request is the protocol\'s, with its id', () {
      expect(FramePageContextReceiver.request('r9'), {
        'type': 'dd-agent:page-context-request',
        'version': 1,
        'id': 'r9',
      });
    });

    test(
      'the collector: the host page\'s entries under the host app\'s, asked at a send',
      () async {
        final p = FakePlatform(page);
        final c = PageContextCollector(
          () => PageContextOptions(
            collect: const PageContextCollect(path: true),
            frame: frame,
            extra: () => {'screen': 'Chat'},
            exclude: const ['secret'],
          ),
          platform: p,
        );
        expect(c.preview(), {'path': '/cart/checkout', 'screen': 'Chat'});
        p.frame!.receiver.accept(
          fromParent: true,
          origin: 'https://host.test',
          data: msg({'path': '/orders', 'screen': 'Host', 'secret': 'x', 'title': 'Orders'}),
        );
        expect(await c.collect(ask: true), {
          'path': '/orders',
          'screen': 'Chat',
          'title': 'Orders',
        });
        expect(p.frame!.requests, 1, reason: 'a send asks the host page');
        c.preview();
        await c.collect();
        expect(p.frame!.requests, 1, reason: 'a preview and a send into a running turn never ask');
      },
    );
  });
}
