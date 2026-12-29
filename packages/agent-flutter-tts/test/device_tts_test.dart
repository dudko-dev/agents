import 'dart:async';

import 'package:dudko_agent_flutter_tts/dudko_agent_flutter_tts.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

/// The platform side of the channel: what was asked of it, and the answers it has not given yet.
class Platform {
  final calls = <MethodCall>[];
  final pending = <int, Completer<Object?>>{};
  Object? voices = const <Object?>[];
  bool speaking = true;

  Future<Object?> handle(MethodCall call) {
    calls.add(call);
    switch (call.method) {
      case 'voices':
        final reply = voices;
        return reply is Completer<Object?> ? reply.future : Future.value(reply);
      case 'speak':
        final id = (call.arguments as Map)['id'] as int;
        return (pending[id] = Completer<Object?>()).future;
      case 'speaking':
        return Future.value(speaking);
      default:
        return Future.value();
    }
  }

  List<String> get methods => [for (final c in calls) c.method];
  Map<Object?, Object?> argumentsOf(String method) =>
      calls.lastWhere((c) => c.method == method).arguments as Map<Object?, Object?>;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late Platform platform;

  setUp(() {
    platform = Platform();
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(
      DeviceTts.channel,
      platform.handle,
    );
  });
  tearDown(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(
      DeviceTts.channel,
      null,
    );
  });

  /// The native side calls Dart.
  Future<void> report(String method, Object? arguments) async {
    await TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.handlePlatformMessage(
      DeviceTts.channel.name,
      const StandardMethodCodec().encodeMethodCall(MethodCall(method, arguments)),
      (_) {},
    );
  }

  testWidgets('the voices are the platform\'s, a network one marked', (tester) async {
    platform.voices = [
      {'name': 'en-us-x-sfg-local', 'locale': 'en-US', 'network': false},
      {'name': 'ru-ru-x-ruc-network', 'locale': 'ru-RU', 'network': true},
      {'name': 'Samantha', 'locale': 'en-US'},
      // Not voices.
      {'name': 3, 'locale': 'en-US'},
      {'name': 'x'},
      'x',
    ];
    final voices = await DeviceTts().voices();
    expect(
      [for (final v in voices) (v.name, v.locale, v.network)],
      [
        ('en-us-x-sfg-local', 'en-US', false),
        ('ru-ru-x-ruc-network', 'ru-RU', true),
        ('Samantha', 'en-US', false),
      ],
    );
  });

  testWidgets('voices that fail or do not come are an error', (tester) async {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(
      DeviceTts.channel,
      (_) async => throw PlatformException(code: 'tts', message: 'no engine'),
    );
    await expectLater(
      DeviceTts().voices(),
      throwsA(isA<DeviceTtsException>().having((e) => e.message, 'message', 'no engine')),
    );
    platform.voices = Completer<Object?>();
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(
      DeviceTts.channel,
      platform.handle,
    );
    Object? error;
    unawaited(DeviceTts().voices().then((_) {}, onError: (Object e) => error = e));
    await tester.pump(const Duration(seconds: 16));
    expect(error, isA<DeviceTtsException>());
  });

  testWidgets('a text is sent with its voice and language, and ends when the platform says', (
    tester,
  ) async {
    final tts = DeviceTts();
    var done = false;
    unawaited(
      tts
          .speak(
            'Hello.',
            voice: const DeviceVoice(name: 'Samantha', locale: 'en-US'),
            language: 'en-US',
          )
          .then((_) => done = true),
    );
    await tester.pump();
    expect(platform.argumentsOf('speak'), {
      'id': 1,
      'text': 'Hello.',
      'voice': {'name': 'Samantha', 'locale': 'en-US'},
      'language': 'en-US',
    });
    expect(done, isFalse);
    platform.pending[1]!.complete();
    await tester.pump();
    expect(done, isTrue);

    unawaited(tts.speak('No voice.'));
    await tester.pump();
    expect(platform.argumentsOf('speak'), {'id': 2, 'text': 'No voice.'});
    platform.pending[2]!.complete();
    await tester.pump();
  });

  testWidgets('a failure of the platform is an error of speak', (tester) async {
    Object? error;
    unawaited(DeviceTts().speak('a').then((_) {}, onError: (Object e) => error = e));
    await tester.pump();
    platform.pending[1]!.completeError(PlatformException(code: 'tts', message: 'no voice data'));
    await tester.pump();
    expect(error, isA<DeviceTtsException>().having((e) => e.message, 'message', 'no voice data'));
  });

  testWidgets('without a platform side speak is an error, not silence', (tester) async {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(
      DeviceTts.channel,
      (_) async => throw MissingPluginException(),
    );
    // And stopping what was never there is not one.
    await DeviceTts().stop();
    Object? error;
    unawaited(DeviceTts().speak('a').then((_) {}, onError: (Object e) => error = e));
    await tester.pump();
    expect(error, isA<DeviceTtsException>());
  });

  testWidgets('stop ends the reading at once, without waiting for the platform', (tester) async {
    final tts = DeviceTts();
    var done = false;
    unawaited(tts.speak('A long text.').then((_) => done = true));
    await tester.pump();
    unawaited(tts.stop());
    await tester.pump();
    expect(done, isTrue);
    expect(platform.methods, ['speak', 'stop']);
    // What the platform says of it later changes nothing.
    platform.pending[1]!.completeError(PlatformException(code: 'tts'));
    await tester.pump();
  });

  testWidgets('a new text ends the one before it, whose late answer does not end the new one', (
    tester,
  ) async {
    final tts = DeviceTts();
    var first = false;
    var second = false;
    unawaited(tts.speak('one').then((_) => first = true));
    unawaited(tts.speak('two').then((_) => second = true));
    await tester.pump();
    expect((first, second), (true, false));
    platform.pending[1]!.complete();
    await tester.pump();
    expect(second, isFalse);
    platform.pending[2]!.complete();
    await tester.pump();
    expect(second, isTrue);
  });

  testWidgets('the start of the reading is told once, for the text being read only', (
    tester,
  ) async {
    final tts = DeviceTts();
    var started = 0;
    unawaited(tts.speak('a', onStart: () => started++));
    await tester.pump();
    await report('start', {'id': 7});
    expect(started, 0);
    await report('start', {'id': 1});
    await report('start', {'id': 1});
    expect(started, 1);
    unawaited(tts.stop());
    await tester.pump();
  });

  testWidgets('a voice that goes quiet without saying so is an error, and the platform stopped', (
    tester,
  ) async {
    Object? error;
    unawaited(DeviceTts().speak('a').then((_) {}, onError: (Object e) => error = e));
    await tester.pump();
    // Still at it: however long it takes.
    for (var i = 0; i < 60; i++) {
      await tester.pump(const Duration(seconds: 2));
    }
    expect(error, isNull);
    platform.speaking = false;
    for (var i = 0; i < 4; i++) {
      await tester.pump(const Duration(seconds: 2));
    }
    expect(error, isNull);
    await tester.pump(const Duration(seconds: 2));
    await tester.pump();
    expect(error, isA<DeviceTtsException>());
    expect(platform.methods.last, 'stop');
  });

  testWidgets('a quiet answer now and then is not the end', (tester) async {
    final tts = DeviceTts();
    Object? error;
    var done = false;
    unawaited(tts.speak('a').then((_) => done = true, onError: (Object e) => error = e));
    await tester.pump();
    for (var i = 0; i < 20; i++) {
      platform.speaking = i % 4 == 3;
      await tester.pump(const Duration(seconds: 2));
    }
    expect((done, error), (false, null));
    platform.pending[1]!.complete();
    await tester.pump();
    expect(done, isTrue);
    // Nothing left asking.
    final asked = platform.calls.length;
    await tester.pump(const Duration(seconds: 30));
    expect(platform.calls.length, asked);
  });
}
