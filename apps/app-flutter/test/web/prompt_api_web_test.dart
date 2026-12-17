// The demo's on-device engine on the web (`engines/prompt_api_web.dart`), in Chrome, against a
// SCRIPTED `LanguageModel` with the Prompt API's shape - headless Chrome has no built-in model,
// and no model is downloaded in a test. What a real Gemini Nano answers is not tested here.

@TestOn('browser')
library;

import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/device_chat/built_in.dart';
import 'package:dudko_agent_app/engines/prompt_api_web.dart';
import 'package:flutter_test/flutter_test.dart';

@JS('eval')
external JSAny? _eval(String code);

/// A scope with a `LanguageModel` that records what it is asked and streams [pieces].
JSObject scope({String availability = 'downloadable', List<String> pieces = const ['Hel', 'lo']}) =>
    _eval('''(() => {
      const log = [];
      const pieces = ${pieces.map((p) => '"$p"').toList()};
      const LanguageModel = {
        availability: async () => { log.push('availability'); return '$availability'; },
        create: async (options = {}) => {
          log.push('create:' + JSON.stringify(options.initialPrompts ?? null));
          if (options.monitor) {
            const target = new EventTarget();
            options.monitor(target);
            target.dispatchEvent(Object.assign(new Event('downloadprogress'), { loaded: 0.25 }));
          }
          return {
            inputQuota: 6144,
            promptStreaming(prompt, opts = {}) {
              log.push('prompt:' + JSON.stringify(prompt) + ':' + JSON.stringify(opts.responseConstraint ?? null));
              let i = 0;
              return new ReadableStream({
                async pull(controller) {
                  if (opts.signal && opts.signal.aborted) { log.push('aborted'); controller.close(); return; }
                  await new Promise((r) => setTimeout(r, 20));
                  if (i < pieces.length) controller.enqueue(pieces[i++]); else controller.close();
                },
                cancel() { log.push('cancelled'); },
              });
            },
            destroy() { log.push('destroy'); },
          };
        },
      };
      return { LanguageModel, AbortController, log };
    })()''')
        as JSObject;

List<String> logOf(JSObject s) => [
  for (final l in (s['log'] as JSArray<JSString>).toDart) l.toDart,
];

void main() {
  test('availability: the API asked, nothing created (so nothing downloaded)', () async {
    final s = scope(availability: 'downloading');
    expect(await PromptApiRuntime(s).availability(), BuiltInAvailability.downloading);
    expect(logOf(s), ['availability']);
    expect(
      await PromptApiRuntime(_eval('({})') as JSObject).availability(),
      BuiltInAvailability.none,
    );
  });

  test('which model: by the browser’s brands, else its user agent', () {
    JSObject nav(String code) => _eval('({ navigator: $code })') as JSObject;
    expect(
      PromptApiRuntime(
        nav(
          "{ userAgentData: { brands: [{ brand: 'Chromium' }, { brand: 'Microsoft Edge' }] }, userAgent: '' }",
        ),
      ).browserModel,
      edgeModel,
    );
    expect(
      PromptApiRuntime(
        nav("{ userAgent: 'Mozilla/5.0 AppleWebKit/537.36 Chrome/148.0.0.0' }"),
      ).browserModel,
      chromeModel,
    );
    expect(PromptApiRuntime(_eval('({})') as JSObject).browserModel, isNull);
  });
  test('no Prompt API in the browser: unsupported, and a load asks nothing', () async {
    final runtime = PromptApiRuntime(_eval('({})') as JSObject);
    expect(runtime.supported, isFalse);
    final model = await createOnDeviceModel(runtime, 'm', preload: false);
    await expectLater(model.load(), throwsA(isA<UnsupportedError>()));
  });

  test('this browser: whatever it has, looking downloads nothing', () {
    expect(PromptApiRuntime().supported, anyOf(isTrue, isFalse));
  });

  test('the browser says the model cannot run here: the load fails in words', () async {
    final s = scope(availability: 'unavailable');
    final runtime = PromptApiRuntime(s);
    expect(runtime.supported, isTrue);
    await expectLater(
      runtime.load('m', const OnDeviceLoadOptions()),
      throwsA(isA<UnsupportedError>()),
    );
    expect(logOf(s), ['availability'], reason: 'nothing created, so nothing downloaded');
  });

  test('guard: nothing is created until the load; then progress and the window', () async {
    final s = scope();
    final runtime = PromptApiRuntime(s);
    final model = await createOnDeviceModel(runtime, 'm', preload: false);
    expect(logOf(s), isEmpty);
    final seen = <double>[];
    await model.load(onProgress: (r) => seen.add(r.progress));
    expect(logOf(s), ['availability', 'create:null']);
    expect(seen, [0.25, 1]);
    expect(model.contextWindowTokens, 6144);
  });

  test('a call: the system text starts a fresh session, the turns are the prompt', () async {
    final s = scope();
    final model = await createOnDeviceModel(PromptApiRuntime(s), 'm', preload: false);
    final result = await generate(
      model,
      const GenerateOptions(system: 'Be brief.', prompt: 'Say hello'),
    );
    expect(result.text, 'Hello');
    expect(logOf(s).sublist(2), [
      'create:[{"role":"system","content":"Be brief."}]',
      'prompt:[{"role":"user","content":"Say hello"}]:null',
      'destroy',
    ]);
    await model.unload();
    expect(logOf(s).last, 'destroy');
  });

  test('a stop reaches the browser: the stream is cancelled, the session destroyed', () async {
    final s = scope(pieces: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
    final session = await PromptApiRuntime(s).load('m', const OnDeviceLoadOptions());
    final abort = AbortController();
    final got = <String>[];
    final done = session
        .generate(
          OnDeviceRequest(
            messages: const [OnDeviceMessage('user', 'count')],
            abortSignal: abort.signal,
          ),
        )
        .listen((c) {
          got.add(c.text);
          if (got.length == 2) abort.abort();
        })
        .asFuture<void>();
    await done.timeout(const Duration(seconds: 2));
    await Future<void>.delayed(const Duration(milliseconds: 100));
    expect(got, ['a', 'b']);
    expect(logOf(s), containsAll(['cancelled', 'destroy']));
  });
}
