// The browser's microphone and loudspeaker of a voice conversation (lib/engines/live_audio/
// live_audio_web.dart), over a stand-in microphone: a tone of the page's own.
//
//   flutter test --platform chrome test/web/live_audio_web_test.dart

@TestOn('browser')
library;

import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show pcmToWav;
import 'package:dudko_agent_app/engines/live_audio/live_audio_web.dart';
import 'package:dudko_agent_flutter/voice_session.dart' show SpeechAudio;
import 'package:flutter_test/flutter_test.dart';
import 'package:web/web.dart' as web;

/// Replaces the page's `getUserMedia`; gives back what puts it back.
void Function() _microphone(Future<web.MediaStream> Function(JSObject constraints) give) {
  final devices = web.window.navigator.mediaDevices as JSObject;
  final own = devices.getProperty('getUserMedia'.toJS);
  devices.setProperty('getUserMedia'.toJS, ((JSObject constraints) => give(constraints).toJS).toJS);
  return () => devices.setProperty('getUserMedia'.toJS, own);
}

Future<void> _until(bool Function() test) async {
  for (var i = 0; i < 250 && !test(); i++) {
    await Future<void>.delayed(const Duration(milliseconds: 20));
  }
  expect(test(), isTrue);
}

void main() {
  late web.AudioContext context;
  late web.MediaStream tone;
  web.MediaStream another() {
    final out = context.createMediaStreamDestination();
    context.createOscillator()
      ..connect(out)
      ..start();
    return out.stream;
  }

  setUp(() {
    context = web.AudioContext();
    tone = another();
  });
  String state(web.MediaStream stream) => stream.getAudioTracks().toDart.single.readyState;
  tearDown(() => context.close().toDart);

  test('it hears in pieces of 40 ms, plays, tells what was heard, is silent at once', () async {
    JSObject? asked;
    final restore = _microphone((constraints) async {
      asked = constraints;
      return tone;
    });
    addTearDown(restore);
    final heard = <Int16List>[];
    final lost = <Object>[];
    final audio = WebLiveAudio();
    await audio.open(onAudio: heard.add, onLost: lost.add);
    final constraints = asked!.getProperty<JSObject>('audio'.toJS);
    expect(constraints.getProperty<JSBoolean>('echoCancellation'.toJS).toDart, isTrue);
    await _until(() => heard.length > 10);
    expect(heard.map((p) => p.length).toSet(), {640});
    expect(heard.last.map((v) => v.abs()).reduce(math.max), greaterThan(3000));

    audio.play(Int16List(24000 * 3));
    await _until(() => audio.playedMs() > 100);
    expect(audio.playedMs(), lessThan(3000));
    audio.silence();
    expect(audio.playedMs(), 0);
    audio.play(Int16List(2400));
    await _until(() => audio.playedMs() > 99);
    expect(audio.playedMs(), closeTo(100, 1));

    final wav = SpeechAudio(pcmToWav(Uint8List(4800)), 'audio/wav');
    expect(await audio.decode(wav), hasLength(2400));
    expect(wav.bytes, hasLength(4844), reason: 'the caller keeps its bytes');

    audio.close();
    final count = heard.length;
    expect(tone.getAudioTracks().toDart.single.readyState, 'ended');
    await Future<void>.delayed(const Duration(milliseconds: 200));
    expect(heard, hasLength(count));
    expect(lost, isEmpty);
  });

  test('a fade is not cut where the piece being played ends', () async {
    addTearDown(_microphone((_) async => tone));
    // When the gain the pieces play through is let go of.
    final prototype = globalContext
        .getProperty<JSObject>('GainNode'.toJS)
        .getProperty<JSObject>('prototype'.toJS);
    final own = prototype.getProperty<JSFunction>('disconnect'.toJS);
    final since = Stopwatch();
    int? letGoAfter;
    prototype.setProperty(
      'disconnect'.toJS,
      ((JSObject node) {
        letGoAfter = since.elapsedMilliseconds;
        own.callAsFunction(node);
      }).toJSCaptureThis,
    );
    addTearDown(() => prototype.setProperty('disconnect'.toJS, own));
    final audio = WebLiveAudio();
    await audio.open(onAudio: (_) {}, onLost: (_) {});
    // 0.2 s ahead, 0.1 s of a first piece, 1 s of a second: the first ends 0.3 s from now.
    audio.play(Int16List(2400));
    audio.play(Int16List(24000));
    since.start();
    unawaited(audio.fadeOut(600));
    await _until(() => letGoAfter != null);
    expect(letGoAfter, greaterThan(500), reason: 'only once the fade is over');
    audio.close();
  });

  test('guard: closed while the browser asks: the microphone goes at once', () async {
    final asking = Completer<web.MediaStream>();
    addTearDown(_microphone((_) => asking.future));
    final audio = WebLiveAudio();
    final opening = audio.open(onAudio: (_) => fail('heard'), onLost: (_) => fail('lost'));
    audio.close();
    asking.complete(tone);
    await opening;
    expect(tone.getAudioTracks().toDart.single.readyState, 'ended');
  });

  test('paused: the microphone is let go; resumed: it is asked for and heard again', () async {
    final given = [tone, another()];
    var asked = 0;
    addTearDown(_microphone((_) async => given[asked++]));
    final heard = <Int16List>[];
    final lost = <Object>[];
    final audio = WebLiveAudio();
    await audio.open(onAudio: heard.add, onLost: lost.add);
    await _until(() => heard.length > 5);
    audio.pauseMicrophone();
    expect(state(given[0]), 'ended');
    final count = heard.length;
    await Future<void>.delayed(const Duration(milliseconds: 200));
    expect(heard, hasLength(count), reason: 'nothing is heard while paused');
    await audio.resumeMicrophone();
    expect(asked, 2);
    await _until(() => heard.length > count + 5);
    expect(heard.last.map((v) => v.abs()).reduce(math.max), greaterThan(3000));
    given[1].getAudioTracks().toDart.single.dispatchEvent(web.Event('ended'));
    expect(lost, hasLength(1), reason: 'the one taken again is watched too');
    audio.close();
    expect(state(given[1]), 'ended');
  });

  test('guard: paused while the browser asks: that microphone goes at once', () async {
    final asking = Completer<web.MediaStream>();
    final second = another();
    var asked = 0;
    addTearDown(_microphone((_) => asked++ == 0 ? asking.future : Future.value(second)));
    final heard = <Int16List>[];
    final audio = WebLiveAudio();
    final opening = audio.open(onAudio: heard.add, onLost: (_) => fail('lost'));
    audio.pauseMicrophone();
    asking.complete(tone);
    await opening;
    expect(state(tone), 'ended');
    await Future<void>.delayed(const Duration(milliseconds: 200));
    expect(heard, isEmpty);
    await audio.resumeMicrophone();
    await _until(() => heard.length > 3);
    audio.close();
  });

  test('guard: paused again while the browser asks for a resume: it goes at once', () async {
    final asking = Completer<web.MediaStream>();
    final second = another();
    var asked = 0;
    addTearDown(_microphone((_) => asked++ == 0 ? Future.value(tone) : asking.future));
    final heard = <Int16List>[];
    final audio = WebLiveAudio();
    await audio.open(onAudio: heard.add, onLost: (_) => fail('lost'));
    audio.pauseMicrophone();
    final resuming = audio.resumeMicrophone();
    audio.pauseMicrophone();
    asking.complete(second);
    await resuming;
    expect(state(second), 'ended');
    audio.close();
  });

  test('guard: the microphone lost is told', () async {
    addTearDown(_microphone((_) async => tone));
    final lost = <Object>[];
    final audio = WebLiveAudio();
    await audio.open(onAudio: (_) {}, onLost: lost.add);
    tone.getAudioTracks().toDart.single.dispatchEvent(web.Event('ended'));
    expect(lost, hasLength(1));
    audio.close();
  });
}
