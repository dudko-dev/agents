// Pictures (`app/images.dart`): the choice of provider and image model as the app makes it (its
// picks on the core's recorded listings are the app's own, run on the same fixtures), whether the
// model takes the person's picture, the instruction's picture rules word for word, and the guard -
// the image model's store answers ONE key, bound to its provider and endpoint.

import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/app/images.dart';
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';

const _fixtures = '../../packages/agent-dart/test/fixtures/models';

List<ModelInfo> listing(String provider) {
  final body = jsonDecode(File('$_fixtures/$provider-models.json').readAsStringSync());
  return provider == 'google' ? parseGoogleModels(body) : parseOpenAIModels(body);
}

ModelInfo m(String id, {String? label}) => ModelInfo(id: id, label: label ?? id, tools: true);

// Shaped like keys, made here: no real credential is in this file.
final googleKey = 'AIza${'Kq3v' * 9}';
final openaiKey = 'sk-${'Tq4w' * 10}';

void main() {
  group('the image model (models/image.ts)', () {
    test('picks as the app does on the same listings', () {
      // The app's `pickImageModel` on these fixtures: gemini-3.1-flash-image, gpt-image-1.
      final google = pickImageModel('google', listing('google'))!;
      expect((google.model.id, google.chosen), ('gemini-3.1-flash-image', false));
      expect(pickImageModel('openai', listing('openai'))!.model.id, 'gpt-image-1');
      // A released Flash before a newer Flash-Lite, a preview or a Pro.
      final without = listing('google').where((m) => m.id != 'gemini-3.1-flash-image').toList();
      expect(pickImageModel('google', without)!.model.id, 'gemini-2.5-flash-image');
      // GPT Image before DALL·E, the full model before its mini, then the newest.
      expect(
        pickImageModel('openai', [
          m('dall-e-3'),
          m('gpt-image-1-mini'),
          m('gpt-image-1'),
        ])!.model.id,
        'gpt-image-1',
      );
      expect(
        pickImageModel('openai', [m('gpt-image-1'), m('gpt-image-1.5')])!.model.id,
        'gpt-image-1.5',
      );
      // Only image models are candidates.
      expect(
        imageModels('google', listing('google')).map((m) => m.id),
        everyElement(matches(RegExp(r'^gemini-.*image'))),
      );
    });

    test('the person\'s model while the listing has it, else the pick', () {
      final chosen = pickImageModel('google', listing('google'), 'gemini-3-pro-image')!;
      expect((chosen.model.id, chosen.chosen), ('gemini-3-pro-image', true));
      // Not listed (or not an image model): the app's pick.
      expect(pickImageModel('google', listing('google'), 'gemini-9-image')!.chosen, isFalse);
      expect(pickImageModel('google', listing('google'), 'gemini-2.5-flash')!.chosen, isFalse);
      // No image model listed, a provider that makes none here.
      expect(pickImageModel('openai', [m('gpt-5')]), isNull);
      expect(pickImageModel('anthropic', [m('claude-x')]), isNull);
    });

    test('which models take the person\'s picture', () {
      expect(imagesTakeReferences('google', m('gemini-3.1-flash-image')), isTrue);
      expect(imagesTakeReferences('openai', m('gpt-image-1')), isTrue);
      expect(imagesTakeReferences('openai', m('dall-e-3')), isFalse);
      expect(imagesTakeReferences('openai', m('gpt-5')), isFalse);
      expect(imagesTakeReferences(null, m('gpt-image-1')), isFalse);
      expect(imagesTakeReferences('openai', null), isFalse);
    });

    test('the provider: off, the choice, the chat\'s, the first that can', () {
      const connected = ['anthropic', 'openai', 'google'];
      String? resolve({bool enabled = true, String? chosen, String? operator}) =>
          resolveImageProvider(
            enabled: enabled,
            chosen: chosen,
            operator: operator,
            connected: connected,
          );
      expect(resolve(enabled: false, chosen: 'google'), isNull);
      expect(resolve(chosen: 'google', operator: 'openai'), 'google');
      expect(resolve(operator: 'google'), 'google');
      expect(resolve(chosen: 'anthropic', operator: 'anthropic'), 'openai');
      expect(resolve(chosen: 'kimi'), 'openai');
      expect(
        resolveImageProvider(
          enabled: true,
          chosen: null,
          operator: null,
          connected: ['anthropic', 'deepseek', 'openrouter'],
        ),
        isNull,
      );
      expect(imageProviderIds, ['google', 'openai', 'cloudflare-gateway']);
    });
  });

  group('the instruction (agent/instructions.ts)', () {
    test('the rule of each choice names the model as JSON', () {
      expect(pictureRule('ask', null), '');
      final ask = pictureRule('ask', 'Nano Banana 2');
      expect(ask, startsWith('- When the user asks for a picture and has not said how'));
      expect(
        ask,
        contains(
          '"Generate an image" (description: made by the image model "Nano Banana 2" with their '
          "key; it uses that key's image quota)",
        ),
      );
      expect(
        pictureRule('generate', 'gpt-image-1'),
        '- When the user asks for a picture, make it with generate_image (the image model '
        '"gpt-image-1") without asking how. Draw it as SVG instead only when they ask for a '
        'drawing, an SVG or a vector, or when generate_image failed for good.',
      );
      expect(
        pictureRule('draw', 'gpt-image-1'),
        startsWith('- When the user asks for a picture, do not ask how'),
      );
      // A name with quotes and line breaks stays one JSON string of at most 80 characters.
      final odd = pictureRule('generate', 'a "b"\n${'x' * 100}');
      expect(odd, contains(r'(the image model "a \"b\" xxxx'));
      expect(odd, isNot(contains('\n')));
    });

    test('with Questions to you off no rule names ask_user: unasked, it draws and says so', () {
      for (final choice in ['ask', 'generate', 'draw']) {
        final rules = imagesInstruction(
          choice: choice,
          image: (provider: 'google', modelId: 'nano', label: 'Nano Banana 2', references: true),
          runJs: true,
          asks: false,
        );
        expect(rules, isNot(contains('ask_user')), reason: choice);
      }
      final rule = pictureRule('ask', 'Nano Banana 2', asks: false);
      expect(rule, contains('draw it yourself as SVG'));
      expect(rule, contains('it can also be generated (made by the image model "Nano Banana 2"'));
    });

    test('the person\'s own picture, by references', () {
      expect(referenceRule(null, true), '');
      expect(
        referenceRule('gpt-image-1', true),
        contains('The image model "gpt-image-1" sees the picture'),
      );
      expect(
        referenceRule('dall-e-3', false),
        startsWith('- The image model "dall-e-3" takes no reference pictures'),
      );
    });

    test('the drawing always; the rules only with an image model, in the app\'s order', () {
      final none = imagesInstruction(choice: 'generate', runJs: true);
      expect(none, contains(generateSentence));
      expect(none, contains('an SVG file written with fs_write into /media'));
      expect(none, contains('; you may check the markup with run_js'));
      expect(none, isNot(contains('When the user asks for a picture, make it')));
      expect(imagesInstruction(choice: 'ask', runJs: false), isNot(contains('run_js')));
      const image = (
        provider: 'google',
        modelId: 'gemini-3.1-flash-image',
        label: 'Nano Banana 2',
        references: true,
      );
      final on = imagesInstruction(choice: 'ask', image: image, runJs: true);
      final draw = on.indexOf('draw it yourself as a vector illustration');
      final rule = on.indexOf('ask them ONCE with ask_user');
      final refs = on.indexOf('sees the picture');
      expect(draw < rule && rule < refs, isTrue);
    });

    test('Files off: nothing drawn, generate_image without asking, no reference', () {
      const image = (
        provider: 'google',
        modelId: 'gemini-3.1-flash-image',
        label: 'Nano Banana 2',
        references: true,
      );
      for (final choice in ['ask', 'draw', 'generate']) {
        final off = imagesInstruction(choice: choice, image: image, runJs: true, files: false);
        expect(off, startsWith(noFilesLines.substring(0, 40)));
        expect(off, contains(noFilesPictureRule('Nano Banana 2')));
        expect(off, contains(noFilesReferenceLine));
        expect(off, isNot(contains('fs_write')));
        expect(off, isNot(contains('/media')));
        expect(off, isNot(contains('ask_user')));
      }
      final none = imagesInstruction(choice: 'ask', runJs: true, files: false);
      expect(none, noFilesLines.trimRight());
      expect(noFilesPictureRule(null), isEmpty);
    });
  });

  group('the settings', () {
    test('on by default, the app\'s pick, ask; only known values kept', () {
      final s = DemoSettings();
      expect((s.imageGeneration, s.imageProvider, s.imageModel, s.pictures), (true, '', '', 'ask'));
      final bad = DemoSettings({
        'imageProvider': 'anthropic',
        'pictures': 'paint',
        'imageModel': openaiKey,
        'imageGeneration': 'no',
      });
      expect(
        (bad.imageGeneration, bad.imageProvider, bad.imageModel, bad.pictures),
        (true, '', '', 'ask'),
      );
      final good = DemoSettings({
        'imageProvider': 'openai',
        'pictures': 'draw',
        'imageModel': 'gpt-image-1',
        'imageGeneration': false,
      });
      expect(
        (good.imageGeneration, good.imageProvider, good.imageModel, good.pictures),
        (false, 'openai', 'gpt-image-1', 'draw'),
      );
    });
  });

  group('GUARD: the image model\'s key', () {
    late ProviderCredentialStore keys;
    setUp(() async {
      keys = ProviderCredentialStore(MemoryVaultForTests());
      await keys.saveKey(ref: 'google', providerType: 'google', apiKey: googleKey);
      await keys.saveKey(ref: 'openai', providerType: 'openai', apiKey: openaiKey);
    });

    test('guard: its own ref only - never another provider\'s key', () async {
      const spec = ProviderModelSpec(
        providerType: 'google',
        model: 'gemini-3.1-flash-image',
        credentialRef: 'google',
      );
      final store = ImageKeyStore(keys, spec);
      expect(await store.getApiKey('google'), googleKey);
      expect(await store.getApiKey('openai'), isNull);
      // Another key of the same provider is not this model's either.
      await keys.saveKey(ref: 'google-work', providerType: 'google', apiKey: '${googleKey}x');
      expect(await store.getApiKey('google-work'), isNull);
    });

    test('guard: bound to the spec\'s provider type and endpoint', () async {
      // A spec that names Google's key for another provider, or another endpoint, gets nothing.
      const wrongType = ProviderModelSpec(
        providerType: 'openai',
        model: 'gpt-image-1',
        credentialRef: 'google',
      );
      expect(await ImageKeyStore(keys, wrongType).getApiKey('google'), isNull);
      const elsewhere = ProviderModelSpec(
        providerType: 'openai',
        model: 'gpt-image-1',
        baseURL: 'https://images.example.com/v1',
        credentialRef: 'openai',
      );
      expect(await ImageKeyStore(keys, elsewhere).getApiKey('openai'), isNull);
    });

    test('guard: a spec with no ref reads no key', () async {
      const spec = ProviderModelSpec(providerType: 'openai', model: 'gpt-image-1');
      expect(await ImageKeyStore(keys, spec).getApiKey('openai'), isNull);
    });
  });
}
