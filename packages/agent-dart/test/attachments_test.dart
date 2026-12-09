// Attachments of a run (`RunOptions.images` / `files`) and the manual compaction
// (`Agent.compact`): ports of the browser core's `images.ts`, `capabilities.ts`, `promptFor` and
// `compact()`.

import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

class FakeModel extends LanguageModel {
  FakeModel({this.modelId = 'gpt-4o', this.provider = 'openai.chat', this.fail});
  @override
  final String modelId;
  @override
  final String provider;
  final Object? fail;
  final calls = <ModelCallOptions>[];
  @override
  Stream<StreamPart> doStream(ModelCallOptions options) async* {
    calls.add(options);
    if (fail != null) throw fail!;
    yield const TextDeltaPart('An answer.');
    yield const FinishPart(finishReason: 'stop', usage: Usage(inputTokens: 3, outputTokens: 2));
  }
}

final png = RunFile(
  data: 'data:image/png;base64,${base64Encode([137, 80, 78, 71])}',
  name: 'shot.png',
);

List<FilePart> filesOf(ModelCallOptions o) => [
  for (final m in o.messages) ...m.content.whereType<FilePart>(),
];

void main() {
  group('images.dart (images.ts)', () {
    test('mediaTypeOf: declared, a data URL, an extension; attachmentKind', () {
      expect(mediaTypeOf(png), 'image/png');
      expect(mediaTypeOf(const RunFile(data: 'abc', mediaType: 'text/csv')), 'text/csv');
      expect(mediaTypeOf(const RunFile(data: 'https://x.test/a/report.PDF')), 'application/pdf');
      expect(mediaTypeOf(const RunFile(data: 'abc', name: 'p.jpg')), 'image/jpeg');
      expect(mediaTypeOf(const RunFile(data: 'abc')), isNull);
      expect(attachmentKind(png), 'image');
      expect(attachmentKind(const RunFile(data: 'abc', name: 'a.pdf')), 'pdf');
      expect(attachmentKind(const RunFile(data: 'abc', name: 'a.zip')), 'file');
    });

    test('toFilePart: bytes from base64 / a data URL / bytes, a URL from a link', () {
      expect(toFilePart(png).data, [137, 80, 78, 71]);
      expect(toFilePart(png).name, 'shot.png');
      final link = toFilePart(const RunFile(data: 'https://x.test/a.png'));
      expect(link.url.toString(), 'https://x.test/a.png');
      expect(link.data, isNull);
      expect(toFilePart(RunFile(data: Uint8List.fromList([1, 2]), mediaType: 'image/gif')).data, [
        1,
        2,
      ]);
      expect(
        toFilePart(const RunFile(data: 'AQI=', name: 'x.bin')).mediaType,
        'application/octet-stream',
      );
    });

    test('the refusal words of the TypeScript core', () {
      expect(
        unsupportedAttachment('m', 'image').message,
        'The model "m" can\'t take images. Remove the image, or switch to a vision-capable model such as Gemini, Claude or GPT-4o/GPT-5.',
      );
      expect(
        unsupportedAttachment('m', 'pdf', 'why').message,
        startsWith('The model "m" can\'t take PDF files (why). Convert'),
      );
      expect(isAttachmentRefusal(Exception('image_url is not supported')), isTrue);
      expect(isAttachmentRefusal(Exception('rate limited')), isFalse);
    });
  });

  group('capabilities.dart (capabilities.ts)', () {
    test('supportsImages / supportsPdf', () {
      expect(supportsImages(FakeModel()), isTrue);
      expect(supportsImages(FakeModel(modelId: 'gpt-3.5-turbo')), isFalse);
      expect(
        supportsImages(FakeModel(provider: 'deepseek.chat', modelId: 'deepseek-chat')),
        isFalse,
      );
      expect(supportsImages(FakeModel(provider: 'deepseek.chat', modelId: 'v4-flash')), isTrue);
      expect(supportsImages(FakeModel(provider: 'web-llm', modelId: 'Phi-3.5-vision')), isTrue);
      expect(supportsImages(FakeModel(provider: 'web-llm', modelId: 'Llama-3')), isFalse);
      expect(supportsImages(FakeModel(provider: 'my-server', modelId: 'x')), isNull);
      expect(supportsImages('anthropic/claude-x/y'), isTrue);
      expect(supportsImages('deepseek/x'), isFalse);
      expect(supportsImages('nobody/x'), isNull);
      expect(supportsPdf(FakeModel()), isTrue);
      expect(supportsPdf(FakeModel(provider: 'moonshot.chat', modelId: 'kimi')), isFalse);
      expect(supportsPdf(FakeModel(provider: 'my-server', modelId: 'x')), isNull);
      expect(supportsPdf(FakeModel(modelId: 'o3-mini')), isFalse);
    });
  });

  group('a run with attachments', () {
    test('the stages get the files; memory keeps their names; the next message is told', () async {
      final model = FakeModel();
      final memory = MemoryStore();
      final agent = await createAgent(
        AgentConfig(model: model, memory: memory, planning: false, logLevel: 'silent'),
      );
      expect(agent.capabilities.images, isTrue);
      final r = await agent.run('What is on it?', RunOptions(images: [png]));
      expect(r.finalText, 'An answer.');
      expect(model.calls, isNotEmpty);
      for (final c in model.calls) {
        expect(filesOf(c).single.mediaType, 'image/png');
      }
      final stored = await memory.load('default');
      expect(stored.first.content, 'What is on it?\n[attached: shot.png]');
      expect(hasAttachedMark(stored.first.content), isTrue);

      model.calls.clear();
      await agent.run('And now?');
      for (final c in model.calls) {
        expect(filesOf(c), isEmpty);
      }
      final prompts = model.calls.map((c) => c.messages.map((m) => m.text).join()).join();
      expect(prompts, contains('nothing is attached to THIS message'));
    });

    test('a model known not to take a kind ends the run before a token is spent', () async {
      final model = FakeModel(modelId: 'gpt-3.5-turbo');
      final agent = await createAgent(AgentConfig(model: model, logLevel: 'silent'));
      final events = <AgentEvent>[];
      final r = await agent.run('Look', RunOptions(images: [png], onEvent: events.add));
      expect(model.calls, isEmpty);
      expect(
        r.finalText,
        startsWith('The model "gpt-3.5-turbo (openai.chat)" can\'t take images.'),
      );
      expect(events.whereType<ErrorEvent>().single.phase, 'run');
    });

    test('inputs win over what is known; vision is the older switch', () async {
      final known = FakeModel(modelId: 'gpt-3.5-turbo');
      final a = await createAgent(
        AgentConfig(model: known, inputs: const AgentInputs(images: true), logLevel: 'silent'),
      );
      expect(a.capabilities.images, isTrue);
      final b = await createAgent(
        AgentConfig(model: FakeModel(), vision: false, logLevel: 'silent'),
      );
      expect(b.capabilities.images, isFalse);
      final c = await createAgent(
        AgentConfig(model: FakeModel(), inputs: const AgentInputs(pdf: false), logLevel: 'silent'),
      );
      final r = await c.run(
        'Read',
        const RunOptions(
          files: [RunFile(data: 'AQI=', name: 'a.pdf')],
        ),
      );
      expect(r.finalText, contains('can\'t take PDF files'));
    });

    test('a provider refusing the files becomes the clear error', () async {
      final model = FakeModel(provider: 'my-server', fail: Exception('image_url not supported'));
      final agent = await createAgent(
        AgentConfig(model: model, planning: false, synthesize: false, logLevel: 'silent'),
      );
      final r = await agent.run('Look', RunOptions(images: [png]));
      expect(r.finalText, contains('can\'t take images (the provider said:'));
    });
  });

  group('compact()', () {
    test('summarises the stored transcript, whatever its size', () async {
      final memory = MemoryStore();
      await memory.replace('default', [
        for (var i = 0; i < 12; i++)
          StoredMessage(role: i.isEven ? 'user' : 'assistant', content: 'turn $i ${'word ' * 40}'),
      ]);
      final agent = await createAgent(
        AgentConfig(model: FakeModel(), memory: memory, logLevel: 'silent'),
      );
      final r = await agent.compact();
      expect(r.compacted, isTrue);
      expect(r.afterTokens, lessThan(r.beforeTokens));
      expect(r.usage.inputTokens, greaterThan(0));
      expect((await memory.load('default')).length, lessThan(12));
    });

    test('nothing without a memory', () async {
      final agent = await createAgent(AgentConfig(model: FakeModel(), logLevel: 'silent'));
      final r = await agent.compact();
      expect(r.compacted, isFalse);
      expect(r.toJson()['beforeTokens'], 0);
    });
  });
}
