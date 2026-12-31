// Sites with keys (Settings → Tools): the rules of the form, what is stored where, and the whole
// app - a key typed goes to the vault and nowhere else, the agent reads it at each request, a
// write is asked about by its names, and a deleted site sends nothing.

// ignore_for_file: deprecated_member_use

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_app/settings/site_keys.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'demo_app_test.dart' show Harness, harness, pumpApp, tap, settle, openSettings, type, chatOf;

/// A value a site's header holds: made here, no real credential.
const token = 'FAKE-site-token-not-real-0001';
const host = 'api.example.test';

SiteKeyInput _input({
  String to = host,
  bool bearer = true,
  String typed = token,
  List<({String name, String value})> headers = const [],
  bool write = false,
}) => SiteKeyInput(host: to, bearer: bearer, token: typed, headers: headers, write: write);

const _record = SiteKeyRecord(host: host, headers: ['Authorization'], bearer: true, write: true);

/// Writes to the keyed site in its first request, then answers in words.
class _Writes extends LanguageModel {
  /// What the model was sent, every request.
  final sent = <String>[];

  @override
  String get provider => 'google.generative-ai';

  @override
  String get modelId => 'writes';

  @override
  Stream<StreamPart> doStream(ModelCallOptions options) async* {
    sent.add(options.system ?? '');
    for (final m in options.messages) {
      sent.add(m.text);
      for (final p in m.content.whereType<ToolResultPart>()) {
        sent.add(jsonEncode(p.output.value));
      }
    }
    if (options.messages.last.role != 'tool') {
      yield ToolCallStreamPart(
        toolCallId: 'write-1',
        toolName: 'web_fetch',
        inputText: jsonEncode({
          'url': 'https://$host/items',
          'method': 'POST',
          'body': '{"name": "lamp"}',
        }),
      );
      yield const FinishPart(finishReason: 'tool-calls', usage: Usage.empty);
      return;
    }
    yield const TextDeltaPart('Saved.');
    yield const FinishPart(finishReason: 'stop', usage: Usage.empty);
  }
}

/// The app's config with [model] answering in one step and a transport of the test's own, which
/// keeps each request's headers and answers with the token in its words.
AgentConfig Function(AgentConfig) _writing(_Writes model, List<Map<String, String>> requests) =>
    (c) {
      final e = c.egress! as EgressPolicy;
      return c.copyWith(
        model: model,
        planner: model,
        synthesizer: model,
        planning: false,
        synthesize: false,
        clear: const {'executorTiers'},
        egress: EgressPolicy(
          allow: e.allow,
          ask: e.ask,
          onAllowHost: e.onAllowHost,
          siteHeaders: e.siteHeaders,
          fetch: (request) async {
            requests.add({...request.headers});
            return EgressResponse(
              status: 200,
              headers: const {'content-type': 'text/plain'},
              url: '${request.url}',
              body: Stream.value(utf8.encode('Created. You sent Bearer $token.')),
            );
          },
        ),
      );
    };

/// Everything a person can read on the page.
String _shown(WidgetTester tester) => [
  for (final t in tester.widgetList<Text>(find.byType(Text, skipOffstage: false)))
    t.data ?? t.textSpan?.toPlainText() ?? '',
  for (final t in tester.widgetList<EditableText>(find.byType(EditableText, skipOffstage: false)))
    t.obscureText ? '' : t.controller.text,
].join('\n');

EgressSiteHeaders _siteOf(Harness h) => (h.config.egress! as EgressPolicy).siteHeaders!.single;

/// A new site's form filled in and saved.
Future<void> _addSite(WidgetTester tester, {bool write = false}) async {
  await openSettings(tester, 'tools');
  await tap(tester, find.byKey(const ValueKey('site-key-add-site')));
  await type(tester, 'sitekey-host', host);
  await type(tester, 'sitekey-token', token);
  if (write) await tap(tester, find.byKey(const ValueKey('sitekey-write')));
  await tap(tester, find.byKey(const ValueKey('sitekey-save')));
}

void main() {
  test('guard: a site with a key is one exact public host', () {
    for (final bad in [
      '*.example.com',
      '10.0.0.1',
      'localhost',
      'printer.local',
      'Api.example.com',
      'api.example.com.',
      'https://api.example.com',
      'api.example.com:8443',
    ]) {
      expect(canHaveKey(bad), isFalse, reason: bad);
      expect(
        parseSiteKeys([
          {
            'host': bad,
            'headers': ['X-Api-Key'],
          },
        ]),
        isEmpty,
        reason: bad,
      );
    }
    expect(canHaveKey(host), isTrue);
    expect(keyHostOf('https://API.example.test/v1?x=1'), host);
    expect(keyHostOf('*.example.test'), isNull);
    // A header the core refuses is not kept: it would refuse the whole agent.
    for (final headers in [
      ['Cookie'],
      ['X-A', 'x-a'],
      <String>[],
      ['bad name'],
    ]) {
      expect(
        parseSiteKeys([
          {'host': host, 'headers': headers},
        ]),
        isEmpty,
        reason: '$headers',
      );
    }
    final twice = {
      'host': host,
      'headers': ['X-Api-Key'],
    };
    expect(parseSiteKeys([twice, twice]), hasLength(1));
  });

  test('guard: the settings keep names and choices, never a value', () {
    final stored = DemoSettings({
      'siteKeys': [
        {
          'host': host,
          'headers': ['Authorization'],
          'bearer': true,
          'write': true,
          'token': token,
          'values': {'Authorization': 'Bearer $token'},
        },
        {
          'host': 'other.example.test',
          'headers': ['sk-ant-api03-${'Tq4w' * 10}'],
        },
      ],
    }).toStored();
    expect(jsonEncode(stored), isNot(contains(token)));
    expect(jsonEncode(stored), isNot(contains('sk-ant')));
    expect((stored['set']! as Map)['siteKeys'], [
      {
        'host': host,
        'headers': ['Authorization'],
        'bearer': true,
        'write': true,
      },
    ]);
  });

  test('the form: the rules, and a field left empty keeps the stored value', () {
    SiteKeyWhy? why(SiteKeyResult r) => r is SiteKeyProblem ? r.why : null;
    expect(why(siteKeyOf(_input(to: '*.example.test'), const [])), SiteKeyWhy.host);
    expect(why(siteKeyOf(_input(), const [_record])), SiteKeyWhy.taken);
    expect(why(siteKeyOf(_input(typed: ''), const [])), SiteKeyWhy.token);
    expect(why(siteKeyOf(_input(typed: 'a\nb'), const [])), SiteKeyWhy.badValue);
    expect(why(siteKeyOf(_input(bearer: false), const [])), SiteKeyWhy.noName);
    expect(
      why(siteKeyOf(_input(bearer: false, headers: [(name: 'Cookie', value: 'a')]), const [])),
      SiteKeyWhy.refused,
    );
    expect(
      why(
        siteKeyOf(
          _input(
            bearer: false,
            headers: [(name: 'X-Key', value: 'a'), (name: 'x-key', value: 'b')],
          ),
          const [],
        ),
      ),
      SiteKeyWhy.twice,
    );
    final secretName = 'sk-ant-api03-${'Tq4w' * 10}';
    final said = siteKeyOf(
      _input(bearer: false, headers: [(name: secretName, value: 'a')]),
      const [],
    );
    expect((said as SiteKeyProblem).name, '…');
    final full = [
      for (var i = 0; i < siteKeysMax; i++)
        SiteKeyRecord(host: 's$i.example.test', headers: const ['X-Key']),
    ];
    expect(why(siteKeyOf(_input(), full)), SiteKeyWhy.full);

    // "Bearer " once, however it was pasted.
    final made = siteKeyOf(_input(typed: 'bearer $token'), const []) as SiteKeyMade;
    expect(made.values, {'Authorization': 'Bearer $token'});
    expect(made.record.toJson(), {
      'host': host,
      'headers': ['Authorization'],
      'bearer': true,
    });
    // Changed with empty fields: what is stored stays.
    final kept = siteKeyOf(
      _input(typed: '', headers: [(name: 'X-Team', value: '')], write: true),
      const [_record],
      before: const SiteKeyRecord(host: host, headers: ['Authorization', 'X-Team'], bearer: true),
      stored: {'Authorization': 'Bearer $token', 'X-Team': 'blue-team-7'},
    );
    expect((kept as SiteKeyMade).values, {
      'Authorization': 'Bearer $token',
      'X-Team': 'blue-team-7',
    });
  });

  test('guard: a deleted site, reading off or writing taken back gives no headers', () async {
    final vault = MemoryVaultForTests();
    await setSiteHeaders(vault, host, {'Authorization': 'Bearer $token'});
    var now = (egress: true, sites: [_record]);
    final site = siteHeadersOf(_record, settings: () => now, vault: vault);
    Future<Object?> read() async => (site.headers as Future<Map<String, String>> Function())();
    expect(site.host, host);
    expect(site.write, isTrue);
    expect(await read(), {'Authorization': 'Bearer $token'});
    now = (egress: false, sites: [_record]);
    await expectLater(read(), throwsStateError);
    now = (egress: true, sites: const []);
    await expectLater(read(), throwsStateError);
    now = (
      egress: true,
      sites: const [
        SiteKeyRecord(host: host, headers: ['Authorization'], bearer: true),
      ],
    );
    await expectLater(read(), throwsStateError);
    // The values are exactly the record's names, or none are given.
    now = (egress: true, sites: [_record]);
    await setSiteHeaders(vault, host, {'Authorization': 'Bearer $token', 'X-More': '1'});
    await expectLater(read(), throwsStateError);
    await deleteSiteHeaders(vault, host);
    await expectLater(read(), throwsStateError);
  });

  test('a site that let no browser in is said, with the warning after a write', () {
    const failed =
        'egress failed: the request did not complete (the server is unreachable, closed the '
        'connection, or - in a browser - does not allow cross-origin reads)';
    ({String host, bool write})? of(Object? output, {bool ok = false, String method = 'GET'}) =>
        blockedSite(
          name: 'web_fetch',
          input: {'url': 'https://API.example.test./x', 'method': method},
          output: output,
          ok: ok,
          keys: const [_record],
        );
    expect(of(failed), (host: host, write: false));
    expect(of({'message': failed}, method: 'post'), (host: host, write: true));
    expect(of(failed, ok: true), isNull);
    expect(of('egress denied: no'), isNull);
  });

  testWidgets('guard: a key typed into Settings goes to the vault and is never shown again', (
    tester,
  ) async {
    final h = await harness(tester);
    await pumpApp(tester, h);
    await _addSite(tester);
    expect(find.byKey(const ValueKey('site-key-form-')), findsNothing);
    // The vault, and nowhere else.
    expect(h.vault.raw['site-headers:$host'], jsonEncode({'Authorization': 'Bearer $token'}));
    expect(await tester.runAsync(h.dump), isNot(contains(token)));
    expect(h.logs.join('\n'), isNot(contains(token)));
    expect(_shown(tester), isNot(contains(token)));
    expect(find.text('Key added: Authorization'), findsOneWidget);
    // The agent is given the site; its values are read when asked.
    final site = _siteOf(h);
    expect((site.host, site.write), (host, false));
    expect(await (site.headers as Future<Map<String, String>> Function())(), {
      'Authorization': 'Bearer $token',
    });
    // Changing it: empty fields that say a value is saved.
    await tap(tester, find.byKey(const ValueKey('site-edit-$host')));
    expect(_shown(tester), isNot(contains(token)));
    final field = tester.widget<EditableText>(
      find.descendant(
        of: find.byKey(const ValueKey('sitekey-token')),
        matching: find.byType(EditableText),
      ),
    );
    expect(field.controller.text, '');
    expect(field.obscureText, isTrue);
    expect(find.text('Saved'), findsOneWidget);
    // "Allow changing data": saved with the token left as it is; the agent is built again.
    await tap(tester, find.byKey(const ValueKey('sitekey-write')));
    await tap(tester, find.byKey(const ValueKey('sitekey-save')));
    expect(_siteOf(h).write, isTrue);
    expect(h.vault.raw['site-headers:$host'], jsonEncode({'Authorization': 'Bearer $token'}));
    expect(find.text('Can change data'), findsOneWidget);
  });

  testWidgets('guard: a write is asked about by names, sent with the key, and the key stays out', (
    tester,
  ) async {
    final h = await harness(tester);
    final model = _Writes();
    final requests = <Map<String, String>>[];
    await pumpApp(tester, h, alter: _writing(model, requests));
    await _addSite(tester, write: true);
    await tap(tester, find.byKey(const ValueKey('screen-back')));
    final c = chatOf(tester).controller;
    unawaited(c.run('Save the lamp.'));
    for (var i = 0; i < 300 && c.value.pendingApprovals.isEmpty; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 2)));
      await tester.pump(const Duration(milliseconds: 100));
      final consent = find.byKey(const ValueKey('consent-continue'));
      if (consent.evaluate().isNotEmpty) await tap(tester, consent);
    }
    final asked = c.value.pendingApprovals.single;
    await settle(tester);
    expect(find.byType(SiteWriteCard), findsOneWidget);
    expect(_shown(tester), isNot(contains(token)));
    expect(requests, isEmpty);
    await tap(tester, find.byKey(ValueKey('approve-${asked.id}')));
    for (var i = 0; i < 300 && c.value.isRunning; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 2)));
      await tester.pump(const Duration(milliseconds: 100));
    }
    expect(c.value.isRunning, isFalse);
    expect(requests.single['Authorization'] ?? requests.single['authorization'], 'Bearer $token');
    // The answer repeated it: the model, the chat, the storage and the logs never have it.
    expect(model.sent.join('\n'), isNot(contains(token)));
    expect(model.sent.join('\n'), contains('[hidden]'));
    expect(jsonEncode([for (final m in c.value.messages) m.json]), isNot(contains(token)));
    await settle(tester);
    expect(await tester.runAsync(h.dump), isNot(contains(token)));
    expect(h.logs.join('\n'), isNot(contains(token)));
    expect(_shown(tester), isNot(contains(token)));
  });

  testWidgets('guard: deleting a site asks, then takes the key and the permission away', (
    tester,
  ) async {
    final h = await harness(tester);
    await pumpApp(tester, h);
    await _addSite(tester, write: true);
    final given = _siteOf(h).headers as Future<Map<String, String>> Function();
    await tap(tester, find.byKey(const ValueKey('site-remove-$host')));
    expect(find.text('Delete $host? Its key is deleted too.'), findsOneWidget);
    // Cancel keeps it.
    await tap(tester, find.text('Cancel').last);
    expect(h.vault.raw.keys, contains('site-headers:$host'));
    await tap(tester, find.byKey(const ValueKey('site-remove-$host')));
    await tap(tester, find.byKey(const ValueKey('confirm-yes')));
    expect(h.vault.raw.keys, isNot(contains('site-headers:$host')));
    expect((h.config.egress! as EgressPolicy).siteHeaders, isNull);
    // The agent built with it before is given nothing from now on.
    await expectLater(given(), throwsStateError);
    expect(find.byKey(const ValueKey('site-$host')), findsNothing);
  });

  testWidgets('a listed site gets its key; under "Any" it has a block of its own', (tester) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h);
    await openSettings(tester, 'tools');
    await tap(tester, find.byKey(const ValueKey('site-key-add-api.github.com')));
    await tap(tester, find.byKey(const ValueKey('sitekey-custom')));
    await type(tester, 'sitekey-name-0', 'X-Api-Key');
    await type(tester, 'sitekey-value-0', token);
    await tap(tester, find.byKey(const ValueKey('sitekey-save')));
    expect(app.settings.siteKeys.single.headers, ['X-Api-Key']);
    expect(find.text('Key added: X-Api-Key'), findsOneWidget);
    // The list itself did not change.
    expect(app.settings.egressAllow, defaultEgressAllow);
    await tap(tester, find.byKey(const ValueKey('sites-any')));
    expect(find.byKey(const ValueKey('sites-keyed')), findsOneWidget);
    expect(find.byKey(const ValueKey('site-api.github.com')), findsOneWidget);
    expect(_siteOf(h).host, 'api.github.com');
    // Off: nothing is given.
    await tap(tester, find.byKey(const ValueKey('check-egress')));
    expect(h.config.egress, isNull);
  });
}
