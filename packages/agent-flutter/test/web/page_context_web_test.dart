// The web platform of the page context in a real browser (`flutter test --platform chrome
// test/web`): the document read for the switches that are on, the focus and the selection taken
// OUTSIDE Flutter's own view, a secret field's value never, and the host page's messages heard only
// from the parent window.

@TestOn('browser')
library;

import 'dart:js_interop';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/src/page_context/page_env_web.dart'
    show WebFrameLink, inFrame, insideFlutter;
import 'package:flutter_test/flutter_test.dart';
import 'package:web/web.dart' as web;

web.HTMLElement add(String tag, {String? text}) {
  final el = web.document.createElement(tag) as web.HTMLElement;
  if (text != null) el.textContent = text;
  web.document.body!.append(el);
  addTearDown(() => el.remove());
  return el;
}

void select(web.Node node) {
  final range = web.document.createRange()..selectNodeContents(node);
  final sel = web.window.getSelection()!..removeAllRanges();
  sel.addRange(range);
  web.document.dispatchEvent(web.Event('selectionchange'));
}

Future<void> settle() => Future<void>.delayed(const Duration(milliseconds: 20));

void main() {
  test('the document, read only for the switches that are on', () async {
    web.document.title = 'Orders — Shop';
    final c = PageContextCollector(
      () => const PageContextOptions(collect: PageContextCollect(title: true, path: true)),
      platform: defaultPageContextPlatform(),
    );
    addTearDown(c.dispose);
    final got = c.preview()!;
    expect(got['title'], 'Orders — Shop');
    expect(got['path'], web.window.location.pathname);
    expect(got.keys.toSet(), {'title', 'path'});
  });

  test('guard: the selection inside Flutter\'s view is never the page\'s', () async {
    final c = PageContextCollector(
      () => const PageContextOptions(collect: PageContextCollect(selection: true)),
      platform: defaultPageContextPlatform(),
    );
    addTearDown(c.dispose);
    c.preview(); // the tracker listens from the first read
    final outside = add('p', text: 'the host page words');
    // A host page's text is selectable (Flutter's own test page turns selection off on its body).
    outside.style.setProperty('user-select', 'text');
    select(outside);
    await settle();
    expect(c.preview(), {'selection': 'the host page words'});
    final view = add('flutter-view');
    final inside = web.document.createElement('span')..textContent = 'the chat box';
    view.append(inside);
    select(inside);
    await settle();
    expect(c.preview(), {
      'selection': 'the host page words',
    }, reason: 'the last selection outside the chat, never the chat\'s own');
    expect(insideFlutter(inside), isTrue);
    expect(insideFlutter(outside), isFalse);
  });

  test('guard: the focus inside Flutter\'s view is the last one outside it', () async {
    final c = PageContextCollector(
      () => const PageContextOptions(collect: PageContextCollect(focus: true)),
      platform: defaultPageContextPlatform(),
    );
    addTearDown(c.dispose);
    c.preview();
    final button = add('button', text: 'Pay now');
    button.focus();
    await settle();
    expect(c.preview()?['focus.label'], 'Pay now');
    final view = add('flutter-view');
    final field = web.document.createElement('textarea') as web.HTMLTextAreaElement;
    view.append(field);
    field.value = 'my message';
    field.focus();
    await settle();
    expect(c.preview()?['focus.label'], 'Pay now');
    expect('${c.preview()}', isNot(contains('my message')));
  });

  test('guard: a password field\'s value never, even with focusValues', () async {
    final c = PageContextCollector(
      () => const PageContextOptions(collect: PageContextCollect(focus: true, focusValues: true)),
      platform: defaultPageContextPlatform(),
    );
    addTearDown(c.dispose);
    c.preview();
    final secret = web.document.createElement('input') as web.HTMLInputElement
      ..type = 'password'
      ..value = 'hunter2';
    web.document.body!.append(secret);
    addTearDown(() => secret.remove());
    secret.focus();
    await settle();
    final got = c.preview();
    expect(got?['focus.type'], 'input:password');
    expect('$got', isNot(contains('hunter2')));
    final search = web.document.createElement('input') as web.HTMLInputElement
      ..type = 'search'
      ..value = 'shoes';
    web.document.body!.append(search);
    addTearDown(() => search.remove());
    search.focus();
    await settle();
    expect(c.preview()?['focus.value'], 'shoes');
  });

  test('guard: a message this window posts itself is not the host page\'s', () async {
    final origin = web.window.location.origin;
    final link = WebFrameLink(PageContextFrame(allowedOrigins: [origin]));
    addTearDown(link.dispose);
    web.window.postMessage(
      {
        'type': pageContextFrameMessageType,
        'version': 1,
        'context': {'path': '/forged'},
      }.jsify(),
      origin.toJS,
    );
    await settle();
    expect(link.latest, isNull, reason: 'its source is this window, not the parent');
    // Outside a frame a request asks nobody and does not wait.
    if (!inFrame()) {
      final watch = Stopwatch()..start();
      await link.request(const Duration(seconds: 5));
      expect(watch.elapsedMilliseconds, lessThan(1000));
    }
  });
}
