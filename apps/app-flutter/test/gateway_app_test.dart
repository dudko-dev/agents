// The Cloudflare AI Gateway in the app, as a person uses it: connected on its own form (both
// halves of the Access service token or neither, the secrets hidden and kept in the vault), the
// chat on it, a model Auto picked that the gateway refuses replaced by the next pick and one
// picked by hand not, its Workers AI route for pictures, reading aloud and speech to text, its
// embeddings for search by meaning, and gone when removed. The gateway is scripted
// (`helpers/scripted_gateway.dart`): every value is made up.

import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/app/i18n.dart';
import 'package:dudko_agent_app/app/voice_ui.dart';
import 'package:dudko_agent_app/demo_app.dart';
import 'package:dudko_agent_app/servers/gateway.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'demo_app_test.dart'
    show
        FakeCapture,
        Harness,
        SilentPlayer,
        harness,
        pumpApp,
        tap,
        settle,
        type,
        choose,
        openSettings,
        runTo,
        chatOf;
import 'helpers/scripted_gateway.dart';

const _noAgreement = 'agree';

/// The gateway connected on the start screen's card, and the chat open on it.
Future<(ScriptedGateway, Harness, DemoAppState)> connect(
  WidgetTester tester, {
  List<String> listed = gatewayListed,
  String url = '$gatewayRoot/compat',
  SpeechAudioPlayer Function()? audioPlayer,
  CreateAudioCapture? capture,
}) async {
  final gateway = ScriptedGateway(listed: listed);
  final h = await harness(tester, googleKey: false);
  final app = await pumpApp(
    tester,
    h,
    listingClient: gateway.client,
    modelClient: gateway.client,
    audioPlayer: audioPlayer,
    capture: capture,
    size: const Size(1280, 900),
  );
  await tap(tester, find.byKey(const ValueKey('provider-cloudflare-gateway')));
  await type(tester, 'gateway-url', url);
  await type(tester, 'gateway-token', 'Bearer $gwToken');
  await type(tester, 'gateway-access-id', gwAccessId);
  await type(tester, 'gateway-access-secret', gwAccessSecret);
  await tap(tester, find.byKey(const ValueKey('gateway-connect')));
  await settle(tester);
  if (find.byKey(const ValueKey('roles-continue')).evaluate().isNotEmpty) {
    await tap(tester, find.byKey(const ValueKey('roles-continue')));
  }
  return (gateway, h, app);
}

/// The model shown for [tier] in Settings → Models.
Future<String> pickOf(WidgetTester tester, String tier) async {
  await openSettings(tester, 'models');
  final row = find.byKey(ValueKey('pick-$tier'));
  final texts = tester
      .widgetList<Text>(find.descendant(of: row, matching: find.byType(Text)))
      .map((t) => t.data ?? '')
      .toList();
  await tap(tester, find.byKey(const ValueKey('screen-close')));
  return texts[1];
}

void _gatewayHeaders(Map<String, String> headers, {required String reason}) {
  expect(headers['cf-aig-authorization'], 'Bearer $gwToken', reason: reason);
  expect(headers['cf-access-client-id'], gwAccessId, reason: reason);
  expect(headers['cf-access-client-secret'], gwAccessSecret, reason: reason);
  expect(headers.keys, isNot(contains('authorization')), reason: reason);
  expect(headers.keys, isNot(contains(gatewayMarkHeader)), reason: reason);
}

void main() {
  testWidgets('guard: half a service token is refused, either half, and nothing is sent', (
    tester,
  ) async {
    final gateway = ScriptedGateway();
    final h = await harness(tester, googleKey: false);
    await pumpApp(tester, h, listingClient: gateway.client, modelClient: gateway.client);
    await tap(tester, find.byKey(const ValueKey('provider-cloudflare-gateway')));
    await type(tester, 'gateway-url', gatewayRoot);
    for (final half in ['gateway-access-id', 'gateway-access-secret']) {
      await type(tester, half, 'one-half');
      for (final button in ['gateway-test', 'gateway-connect']) {
        await tap(tester, find.byKey(ValueKey(button)));
        expect(find.text(tr('err.cfAccessPair')), findsOneWidget, reason: '$half $button');
      }
      await type(tester, half, '');
    }
    expect(gateway.requests, isEmpty);
    expect(await tester.runAsync(h.keys.bindings), isEmpty);
  });

  testWidgets('guard: the form says its fields in words, not by their keys', (tester) async {
    final h = await harness(tester, googleKey: false);
    await pumpApp(tester, h);
    await tap(tester, find.byKey(const ValueKey('provider-cloudflare-gateway')));
    final words = [
      for (final t in tester.widgetList<Text>(
        find.descendant(
          of: find.byKey(const ValueKey('gateway-form')),
          matching: find.byType(Text, skipOffstage: false),
          skipOffstage: false,
        ),
      ))
        t.data ?? '',
    ];
    expect(words.where(RegExp(r'^[a-z]+(\.[A-Za-z]+)+$').hasMatch), isEmpty);
    expect(
      words,
      containsAll([
        'Gateway address',
        'Gateway token (optional)',
        'Cloudflare Access: Client ID (optional)',
        'Cloudflare Access: Client Secret (optional)',
        'Picture model (optional)',
      ]),
    );
  });

  testWidgets('guard: the token and the service token are hidden as typed', (tester) async {
    final h = await harness(tester, googleKey: false);
    await pumpApp(tester, h);
    await tap(tester, find.byKey(const ValueKey('provider-cloudflare-gateway')));
    bool hidden(String key) => tester
        .widget<TextField>(
          find.descendant(of: find.byKey(ValueKey(key)), matching: find.byType(TextField)),
        )
        .obscureText;
    for (final key in ['gateway-token', 'gateway-access-id', 'gateway-access-secret']) {
      expect(hidden(key), isTrue, reason: key);
    }
    for (final key in ['gateway-url', 'gateway-image-model']) {
      expect(hidden(key), isFalse, reason: key);
    }
  });

  testWidgets('Test connection, then Connect: the address without /compat, the headers, the '
      'secrets in the vault only', (tester) async {
    final gateway = ScriptedGateway();
    final h = await harness(tester, googleKey: false);
    final app = await pumpApp(
      tester,
      h,
      listingClient: gateway.client,
      modelClient: gateway.client,
      size: const Size(1280, 900),
    );
    await tap(tester, find.byKey(const ValueKey('provider-cloudflare-gateway')));
    await type(tester, 'gateway-url', '$gatewayRoot/compat/');
    await type(tester, 'gateway-token', 'Bearer $gwToken');
    await type(tester, 'gateway-access-id', gwAccessId);
    await type(tester, 'gateway-access-secret', gwAccessSecret);
    await tap(tester, find.byKey(const ValueKey('gateway-test')));
    await settle(tester);
    expect(find.byKey(const ValueKey('gateway-tested')), findsOneWidget);
    // Nine of the eleven listed: the two `workers-ai/` ids without `@` are not counted.
    expect(
      find.textContaining(
        tr('local.testOk', {'url': gatewayRoot, 'count': 9, 'models': ''}).split(':').first,
      ),
      findsOneWidget,
    );
    expect(find.textContaining('llama-3.1-8b-instruct'), findsNothing);
    expect(await tester.runAsync(h.keys.bindings), isEmpty, reason: 'a test saves nothing');

    await tap(tester, find.byKey(const ValueKey('gateway-connect')));
    await settle(tester);
    for (final r in gateway.requests) {
      expect('${r.url}', '$gatewayRoot/compat/models');
      _gatewayHeaders(r.headers, reason: 'the listing');
    }
    expect(app.screens, isNotEmpty);
    expect(
      {
        for (final b in (await tester.runAsync(h.keys.bindings))!)
          (b.ref, b.providerType, b.origin),
      },
      {
        ('cloudflare-gateway', 'cloudflare-gateway', gatewayRoot),
        ('cloudflare-gateway-access', 'cloudflare-gateway', gatewayRoot),
      },
    );
    final kept = await tester.runAsync(h.dump);
    for (final secret in [gwToken, gwAccessId, gwAccessSecret]) {
      expect(kept, isNot(contains(secret)));
      expect(h.logs.join('\n'), isNot(contains(secret)));
    }
    expect(kept, contains(gatewayRoot));
  });

  testWidgets('the chat on the gateway: /compat with its headers, no Authorization', (
    tester,
  ) async {
    final (gateway, h, app) = await connect(tester);
    final answer = await runTo(tester, chatOf(tester).controller, 'Capital of France?');
    expect(answer.content, contains('Paris'));
    final chats = gateway.to('/compat/chat/completions');
    expect(chats, isNotEmpty);
    for (final r in chats) {
      expect('${r.url}', '$gatewayRoot/compat/chat/completions');
      _gatewayHeaders(r.headers, reason: 'a chat call');
    }
    // The bare `workers-ai/` ids are never picked.
    expect(gateway.asked, everyElement(isNot('workers-ai/llama-3.1-8b-instruct')));
    expect(find.byKey(const ValueKey('model-unavailable')), findsNothing);
    expect(app.screens, isEmpty);
  });

  for (final (name, refusal) in const [
    ('410', retired410),
    ('5028', retired5028),
    ('5007', noSuch5007),
    ('5016', licence5016),
  ]) {
    testWidgets('guard: a model Auto picked that answers $name is replaced, the run goes on', (
      tester,
    ) async {
      final (gateway, h, app) = await connect(tester);
      gateway.refuseNext = refusal;
      final answer = await runTo(tester, chatOf(tester).controller, 'Capital of France?');
      await settle(tester);
      expect(answer.content, contains('Paris'));
      final gone = gateway.refused.keys.single;
      expect(gateway.asked.first, gone);
      // Asked once: every later call of that role goes to the successor.
      expect(gateway.asked.where((m) => m == gone), hasLength(1));
      expect(find.byKey(const ValueKey('model-unavailable')), findsNothing);
      // The pick moved in Settings too, and the next run does not ask the gone one.
      for (final tier in ['smart', 'medium', 'cheap']) {
        expect(await pickOf(tester, tier), isNot(gone), reason: tier);
      }
      gateway.calls.clear();
      await runTo(tester, chatOf(tester).controller, 'And of Spain?');
      expect(gateway.asked, isNot(contains(gone)));
      // A licence is never accepted for the person.
      for (final r in gateway.to('/compat/chat/completions')) {
        final sent = jsonDecode(r.body) as Map<String, Object?>;
        for (final m in sent['messages']! as List) {
          expect((m as Map)['content'], isNot(_noAgreement));
        }
      }
    });
  }

  testWidgets('guard: a successor that is gone too is replaced as well, with no cap', (
    tester,
  ) async {
    final (gateway, h, app) = await connect(tester);
    // Every chat model but one is retired.
    const stays = 'anthropic/claude-sonnet-4-5';
    for (final id in gatewayListed) {
      if (id != stays && !id.contains('embedding') && !id.contains('bge')) {
        gateway.refused[id] = retired410;
      }
    }
    final answer = await runTo(tester, chatOf(tester).controller, 'Capital of France?');
    await settle(tester);
    expect(answer.content, contains('Paris'));
    final tried = gateway.asked.toSet()..remove(stays);
    expect(tried.length, greaterThanOrEqualTo(2), reason: '${gateway.asked}');
    for (final gone in tried) {
      expect(gateway.asked.where((m) => m == gone), hasLength(1), reason: gone);
    }
    expect(find.byKey(const ValueKey('model-unavailable')), findsNothing);
  });

  testWidgets('guard: a model picked by hand is never replaced', (tester) async {
    final (gateway, h, app) = await connect(tester);
    const hand = 'workers-ai/@cf/openai/gpt-oss-120b';
    await openSettings(tester, 'models');
    await tap(tester, find.byKey(const ValueKey('roles-open')));
    for (final tier in ['smart', 'medium', 'cheap']) {
      await choose(tester, 'tier-select-$tier', hand);
    }
    await tap(tester, find.byKey(const ValueKey('screen-close')));
    gateway.refused[hand] = retired410;
    await runTo(tester, chatOf(tester).controller, 'Capital of France?');
    await settle(tester);
    expect(gateway.asked, isNotEmpty);
    expect(gateway.asked, everyElement(hand));
    expect(find.byKey(const ValueKey('model-unavailable')), findsOneWidget);
  });

  testWidgets('guard: a licence wanted of a hand-picked model marks nothing: Auto keeps it', (
    tester,
  ) async {
    final (gateway, h, app) = await connect(tester);
    final auto = await pickOf(tester, 'smart');
    Future<void> set(String label) async {
      await openSettings(tester, 'models');
      await tap(tester, find.byKey(const ValueKey('roles-open')));
      for (final tier in ['smart', 'medium', 'cheap']) {
        await choose(tester, 'tier-select-$tier', label);
      }
      await tap(tester, find.byKey(const ValueKey('screen-close')));
    }

    await set(auto);
    gateway.refused[auto] = licence5016;
    await runTo(tester, chatOf(tester).controller, 'Capital of France?');
    await settle(tester);
    expect(gateway.asked, everyElement(auto));
    expect(find.byKey(const ValueKey('model-unavailable')), findsOneWidget);
    // The person accepts the licence on the provider's page: it is Auto's pick still.
    await set('Automatic');
    expect(await pickOf(tester, 'smart'), auto);
  });

  testWidgets('guard: a 403 that is no licence stays an error: nothing takes over', (tester) async {
    final (gateway, h, app) = await connect(tester);
    gateway.refuseNext = forbidden403;
    await runTo(tester, chatOf(tester).controller, 'Capital of France?');
    await settle(tester);
    final refused = gateway.refused.keys.single;
    expect(gateway.asked, everyElement(refused));
    expect(find.byKey(const ValueKey('model-unavailable')), findsOneWidget);
    // Not marked as gone: it is still the pick.
    expect(await pickOf(tester, 'smart'), refused);
  });

  testWidgets('pictures and speech to text go to the Workers AI route with the headers', (
    tester,
  ) async {
    final (gateway, h, app) = await connect(tester);
    final media = h.config.media!;
    final signal = AbortController().signal;
    final picture = await tester.runAsync(
      () => (media.imageModel! as ImageModel).generate(const ImageRequest(prompt: 'a fox'), signal),
    );
    expect(picture, gatewayPng);
    final heard = await tester.runAsync(
      () => (media.transcriptionModel! as TranscriptionModel).transcribe(
        Uint8List.fromList([1, 2, 3]),
        signal,
      ),
    );
    expect(heard!.text, 'hello there');
    expect(
      [
        for (final r in gateway.requests.where((r) => r.url.path.contains('/workers-ai/')))
          '${r.url}',
      ],
      [
        '$gatewayRoot/workers-ai/@cf/black-forest-labs/flux-1-schnell',
        '$gatewayRoot/workers-ai/@cf/openai/whisper-large-v3-turbo',
      ],
    );
    for (final r in gateway.requests.where((r) => r.url.path.contains('/workers-ai/'))) {
      _gatewayHeaders(r.headers, reason: r.url.path);
    }
  });

  testWidgets('Listen reads through the gateway\'s Deepgram voice', (tester) async {
    final (gateway, h, app) = await connect(tester, audioPlayer: SilentPlayer.new);
    await openSettings(tester, 'voice');
    await choose(tester, 'tts-provider', readProviderLabel(gatewayLabel));
    // Its voices have one speaker each: nothing to pick.
    expect(find.byKey(const ValueKey('tts-voice')), findsNothing);
    await tap(tester, find.byKey(const ValueKey('screen-close')));
    final answer = await runTo(tester, chatOf(tester).controller, 'Capital of France?');
    await settle(tester);
    await tap(tester, find.byKey(ValueKey('read-aloud-${answer.id}')));
    for (var i = 0; i < 20 && gateway.to('/aura-2-en').isEmpty; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
      await tester.pump(const Duration(milliseconds: 50));
      final consent = find.byKey(const ValueKey('consent-continue'));
      if (consent.evaluate().isNotEmpty) await tap(tester, consent);
    }
    final speech = gateway.to('/aura-2-en').single;
    expect('${speech.url}', '$gatewayRoot/workers-ai/@cf/deepgram/aura-2-en');
    expect((jsonDecode(speech.body) as Map)['text'], contains('Paris'));
    _gatewayHeaders(speech.headers, reason: 'speech');
    await tester.pump(const Duration(minutes: 3));
  });

  testWidgets('Settings → Voice names no key for the gateway, which has none of a provider', (
    tester,
  ) async {
    await connect(tester, audioPlayer: SilentPlayer.new, capture: FakeCapture.new);
    await openSettings(tester, 'voice');
    await choose(tester, 'tts-provider', readProviderLabel(gatewayLabel));
    final dictation = find.byKey(const ValueKey('dictation-provider'));
    expect(
      find.descendant(of: dictation, matching: find.text('Your Cloudflare AI Gateway')),
      findsOneWidget,
    );
    // Nor the rest of the screen: dictation, voice messages, read aloud.
    final words = [
      for (final t in tester.widgetList<Text>(
        find.descendant(of: find.byKey(const ValueKey('voice')), matching: find.byType(Text)),
      ))
        t.data ?? '',
    ];
    expect(words, contains(sttSendsGateway));
    expect(words, contains(readSendsGateway));
    expect(words, contains(messagesNote(gatewayLabel)));
    expect(words.where((w) => w.contains('your key')), isEmpty);
  });

  testWidgets('search by meaning embeds on /compat with the headers, asked first', (tester) async {
    final (gateway, h, app) = await connect(tester);
    await runTo(tester, chatOf(tester).controller, 'Capital of France?');
    await settle(tester);
    await openSettings(tester, 'memory');
    await tap(tester, find.byKey(const ValueKey('semantic-switch')));
    final consent = find.byKey(const ValueKey('consent-continue'));
    if (consent.evaluate().isNotEmpty) await tap(tester, consent);
    expect(app.settings.semanticSearch, isTrue);
    expect(app.settings.semanticProvider, 'cloudflare-gateway');
    expect(app.settings.semanticModel, 'workers-ai/@cf/baai/bge-m3');
    for (var i = 0; i < 40 && gateway.to('/compat/embeddings').isEmpty; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
      await tester.pump(const Duration(seconds: 1));
    }
    final sent = gateway.to('/compat/embeddings');
    expect(sent, isNotEmpty);
    for (final r in sent) {
      expect('${r.url}', '$gatewayRoot/compat/embeddings');
      expect((jsonDecode(r.body) as Map)['model'], 'workers-ai/@cf/baai/bge-m3');
      _gatewayHeaders(r.headers, reason: 'embeddings');
    }
    await tester.pump(const Duration(minutes: 3));
  });

  testWidgets('removed: its secrets, its address and the chat on it', (tester) async {
    final (gateway, h, app) = await connect(tester);
    await openSettings(tester, 'providers');
    await tap(tester, find.byKey(const ValueKey('remove-key-cloudflare-gateway')));
    expect(find.text(tr('set.removeConfirm', {'provider': gatewayLabel})), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('confirm-yes')));
    await settle(tester);
    expect(await tester.runAsync(h.keys.bindings), isEmpty);
    expect(await tester.runAsync(h.dump), isNot(contains(gatewayRoot)));
  });
}
