// The demo's microphone (`lib/engines/recorder.dart`) against a scripted `record` recorder: what
// is asked, what is handed back, and that the recorder is let go whichever way it ends.

import 'dart:async';
import 'dart:typed_data';

import 'package:dudko_agent_app/engines/live_audio/headphones.dart';
import 'package:dudko_agent_app/engines/recorder.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/foundation.dart' show TargetPlatform;
import 'package:flutter_test/flutter_test.dart';
import 'package:record/record.dart';

class FakeRecorder implements PcmRecorder {
  bool allowed = true;
  bool pcm = true;
  Object? startFails;
  final calls = <String>[];
  RecordConfig? config;
  final _out = StreamController<Uint8List>();

  void say(List<int> bytes) => _out.add(Uint8List.fromList(bytes));

  @override
  Future<bool> hasPermission() async {
    calls.add('permission');
    return allowed;
  }

  @override
  Future<bool> isEncoderSupported(AudioEncoder encoder) async => pcm;

  @override
  Future<Stream<Uint8List>> startStream(RecordConfig config) async {
    calls.add('start');
    this.config = config;
    final fail = startFails;
    if (fail != null) throw fail;
    return _out.stream;
  }

  @override
  Future<void> stop() async {
    calls.add('stop');
    // Not awaited: an unlistened controller's close never completes.
    unawaited(_out.close());
  }

  @override
  Future<void> cancel() async {
    calls.add('cancel');
    if (!_out.isClosed) unawaited(_out.close());
  }

  @override
  Future<void> dispose() async => calls.add('dispose');
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('records 16-bit PCM, 16 kHz mono, and hands it back as WAV - then lets go', () async {
    final r = FakeRecorder();
    final c = PluginAudioCapture(r);
    await c.start();
    expect(r.calls, ['permission', 'start']);
    expect(r.config!.encoder, AudioEncoder.pcm16bits);
    expect(r.config!.sampleRate, 16000);
    expect(r.config!.numChannels, 1);
    r.say([1, 2, 3, 4]);
    r.say([5, 6]);
    final audio = await c.stop();
    expect(audio.mediaType, 'audio/wav');
    expect(String.fromCharCodes(audio.bytes.sublist(0, 4)), 'RIFF');
    expect(String.fromCharCodes(audio.bytes.sublist(8, 12)), 'WAVE');
    expect(ByteData.sublistView(audio.bytes).getUint32(24, Endian.little), 16000);
    expect(audio.bytes.sublist(44), [1, 2, 3, 4, 5, 6]);
    expect(r.calls, ['permission', 'start', 'stop', 'dispose']);
  });

  test('a Bluetooth headset records on Android 12 and newer, and not before', () async {
    final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    addTearDown(() => messenger.setMockMethodCallHandler(headphonesChannel, null));
    for (final (level, headset) in [(30, false), (31, true), (36, true), (null, true)]) {
      messenger.setMockMethodCallHandler(headphonesChannel, (call) async {
        expect(call.method, 'apiLevel');
        return level;
      });
      expect(await recordsFromHeadset(platform: TargetPlatform.android), headset);
      final r = FakeRecorder();
      final c = PluginAudioCapture(
        r,
        headsetMicrophone: () => recordsFromHeadset(platform: TargetPlatform.android),
      );
      await c.start();
      expect(r.config!.androidConfig.manageBluetooth, headset);
      await c.cancel();
    }
    messenger.setMockMethodCallHandler(headphonesChannel, (_) => fail('asked'));
    expect(await recordsFromHeadset(platform: TargetPlatform.iOS), isTrue);
  });

  test('guard: a refused permission - not-allowed, nothing started', () async {
    final r = FakeRecorder()..allowed = false;
    final c = PluginAudioCapture(r);
    await expectLater(
      c.start(),
      throwsA(isA<MicError>().having((e) => e.code, 'code', 'not-allowed')),
    );
    expect(r.calls, ['permission']);
    // `startRecording` then lets the capture go: the recorder is released.
    await c.cancel();
    expect(r.calls.last, 'dispose');
  });

  test('no PCM here: unsupported; a start that fails: busy', () async {
    final r = FakeRecorder()..pcm = false;
    await expectLater(
      PluginAudioCapture(r).start(),
      throwsA(isA<MicError>().having((e) => e.code, 'code', 'unsupported')),
    );
    final busy = FakeRecorder()..startFails = Exception('held');
    await expectLater(
      PluginAudioCapture(busy).start(),
      throwsA(isA<MicError>().having((e) => e.code, 'code', 'busy')),
    );
  });

  test('guard: cancel drops the audio and lets the recorder go', () async {
    final r = FakeRecorder();
    final c = PluginAudioCapture(r);
    await c.start();
    r.say([9, 9, 9]);
    await c.cancel();
    expect(r.calls, ['permission', 'start', 'cancel', 'dispose']);
  });

  test('nothing recorded: no bytes, no header', () async {
    final r = FakeRecorder();
    final c = PluginAudioCapture(r);
    await c.start();
    final audio = await c.stop();
    expect(audio.bytes, isEmpty);
  });
}
