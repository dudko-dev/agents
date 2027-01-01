// The loudspeaker fed by a timer (lib/engines/live_audio/fed_player.dart) over a stand-in for
// Android's: a small buffer that is played only once it is FULL, and again after a gap, with a way
// to the ear behind it.

import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent_app/engines/live_audio/fed_player.dart';
import 'package:dudko_agent_app/engines/live_audio/headphones.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

const _rate = 24; // samples in a millisecond
const _buffer = 100 * _rate;
const _way = 150 * _rate;

class FakeStream implements SampleStream {
  final waiting = <int>[];

  /// What came out of the loudspeaker, silence between and after included.
  final out = <int>[];
  final _on = <int>[];
  bool filling = true;
  bool lost = false;
  bool stopped = false;
  bool closed = false;

  @override
  int taken = 0;
  @override
  int heard = 0;

  @override
  int write(Int16List pcm) {
    if (closed) throw StateError('written to after it was closed');
    if (lost) throw const StreamLost();
    final n = math.min(pcm.length, _buffer - waiting.length);
    waiting.addAll(pcm.take(n));
    if (waiting.length == _buffer) filling = false;
    return n;
  }

  void pass(int ms) {
    if (closed || lost || stopped) return;
    for (var i = 0; i < ms * _rate; i++) {
      if (!filling && waiting.isEmpty) filling = true;
      if (!filling) {
        _on.add(waiting.removeAt(0));
        taken++;
      }
      if (taken - heard > _way || (filling && heard < taken)) out.add(_on[heard++]);
    }
  }

  @override
  void close() => closed = true;
}

void main() {
  late List<FakeStream> streams;
  late FedPlayer player;
  var refuse = false;
  setUp(() {
    streams = [];
    refuse = false;
    player = FedPlayer(() {
      if (refuse) throw StateError('no device');
      streams.add(FakeStream());
      return streams.last;
    });
  });

  Future<void> pass(WidgetTester tester, int ms) async {
    for (var i = 0; i < ms; i += 20) {
      streams.last.pass(20);
      await tester.pump(const Duration(milliseconds: 20));
    }
  }

  Int16List sound(int ms, [int from = 1]) =>
      Int16List.fromList([for (var i = 0; i < ms * _rate; i++) i % 9000 + from]);

  testWidgets('a sound cut short ends in a ramp, and the rest is dropped', (tester) async {
    await player.open();
    player.play(Int16List(3000 * _rate)..fillRange(0, 3000 * _rate, 8000));
    await pass(tester, 500);
    expect(player.fadeOut(150), isTrue);
    await pass(tester, 1000);
    final got = [...streams.single.out.where((v) => v != 0)];
    final start = got.indexWhere((v) => v != 8000);
    expect(start, greaterThan(400 * _rate), reason: 'what was given before is as it was');
    expect(got.length - start, lessThanOrEqualTo(150 * _rate));
    expect(got.length - start, greaterThan(100 * _rate));
    for (var i = start + 1; i < got.length; i++) {
      expect(got[i], lessThanOrEqualTo(got[i - 1]));
    }
    expect(got.last, lessThan(100));
    expect(player.playedMs(), lessThan(1000), reason: 'not the three seconds');
    player.silence();
    expect(player.fadeOut(150), isFalse, reason: 'nothing left to turn down');
  });

  for (final ms in [10, 90, 100, 130, 800, 3000]) {
    testWidgets('guard: an answer of $ms ms is heard to its end', (tester) async {
      await player.open();
      player.play(sound(ms));
      await pass(tester, ms + 500);
      expect(player.playedMs(), ms);
      expect(streams.single.out.where((v) => v != 0), sound(ms));
      // Heard: nothing feeds it any more.
      final taken = streams.single.taken + streams.single.waiting.length;
      await pass(tester, 1000);
      expect(streams.single.taken + streams.single.waiting.length, taken);
      player.close();
    });
  }

  testWidgets('what was heard is told by the ear, not by the buffer, and never too much', (
    tester,
  ) async {
    await player.open();
    player.play(sound(1000));
    var last = 0.0;
    for (var i = 0; i < 70; i++) {
      await pass(tester, 20);
      final at = player.playedMs();
      expect(at, inInclusiveRange(last, 1000));
      expect(at, streams.single.out.where((v) => v != 0).length / _rate);
      last = at;
    }
    expect(last, 1000);
    player.close();
  });

  testWidgets(
    'guard: a piece that comes late is heard too, and the silence before is not counted',
    (tester) async {
      await player.open();
      player.play(sound(300));
      await pass(tester, 1500);
      expect(player.playedMs(), 300);
      player.play(sound(30, 100));
      await pass(tester, 700);
      expect(player.playedMs(), 330);
      expect(streams.single.out.where((v) => v != 0), [...sound(300), ...sound(30, 100)]);
      player.close();
    },
  );

  testWidgets('pieces that come in time follow one another without a gap', (tester) async {
    await player.open();
    // Each comes 60 ms before the sound would end.
    player.play(sound(60));
    for (var i = 0; i < 9; i++) {
      player.play(sound(100, 1 + i * 2400));
      await pass(tester, 100);
    }
    await pass(tester, 700);
    final out = streams.single.out.skipWhile((v) => v == 0).take(960 * _rate).toList();
    expect(out, everyElement(isNonZero));
    player.close();
  });

  testWidgets('guard: another device: what was not heard is played there, once', (tester) async {
    await player.open();
    player.play(sound(1000));
    await pass(tester, 500);
    final first = streams.single..lost = true;
    final before = player.playedMs();
    expect(before, inExclusiveRange(0, 500));
    // The new device is not there at once.
    refuse = true;
    await tester.pump(const Duration(milliseconds: 100));
    player.play(sound(100, 5000));
    expect(first.closed, isTrue);
    expect(player.playedMs(), before);
    refuse = false;
    await tester.pump(const Duration(milliseconds: 20));
    await pass(tester, 1500);
    expect(streams, hasLength(2));
    expect([...first.out, ...streams.last.out].where((v) => v != 0), [
      ...sound(1000),
      ...sound(100, 5000),
    ]);
    expect(player.playedMs(), 1100);
    player.close();
  });

  testWidgets('guard: silence closes the stream at once; the next sound opens one', (tester) async {
    await player.open();
    player.silence();
    expect(streams.single.closed, isFalse, reason: 'nothing sounded');
    player.play(sound(1000));
    await pass(tester, 400);
    player.silence();
    expect(streams.single.closed, isTrue);
    expect(player.playedMs(), 0);
    player.play(sound(50, 7000));
    await pass(tester, 600);
    expect(streams.last.out.where((v) => v != 0), sound(50, 7000));
    player.close();
    expect(streams.last.closed, isTrue);
    player.play(sound(50));
    expect(streams, hasLength(2));
  });

  test('no loudspeaker at all: said so by the first sound', () {
    refuse = true;
    expect(() => player.play(sound(10)), throwsStateError);
    player.close();
  });

  testWidgets('guard: headphones that cannot be told count as there', (tester) async {
    final messenger = tester.binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(headphonesChannel, (call) async {
      expect(call.method, 'headphones');
      return false;
    });
    addTearDown(() => messenger.setMockMethodCallHandler(headphonesChannel, null));
    expect(await headphonesConnected(), isFalse);
    messenger.setMockMethodCallHandler(
      headphonesChannel,
      (_) async => throw PlatformException(code: 'no'),
    );
    expect(await headphonesConnected(), isTrue);
  });
}
