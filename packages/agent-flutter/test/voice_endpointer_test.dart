// The end of a turn: agent-web-ui's `tests/voice-endpointer.test.ts`, case by case.
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/voice_clock.dart';

Object wire(EndpointerEvent event) => switch (event) {
  EndpointerStart(:final agoMs) => ('start', agoMs),
  EndpointerEnd(:final cut, :final durationMs) => (cut ? 'max-length' : 'silence', durationMs),
  EndpointerDiscard() => 'discard',
};

({Endpointer endpointer, List<Object> events}) run(
  List<VoiceFrame> all, [
  EndpointerOptions options = const EndpointerOptions(),
]) {
  final endpointer = Endpointer(options);
  return (
    endpointer: endpointer,
    events: [for (final frame in all) ?endpointer.push(frame)].map(wire).toList(),
  );
}

void main() {
  test('an utterance starts after enough speech, dated back, and ends on a pause', () {
    final r = run([...frames(false, 500), ...frames(true, 1000), ...frames(false, 700)]);
    expect(r.events, [('start', 150), ('silence', 1000)]);
    expect(r.endpointer.state, EndpointerState.quiet);
  });

  test('the start is dated back over the gaps in its first speech', () {
    expect(run([...frames(true, 100), ...frames(false, 200), ...frames(true, 50)]).events, [
      ('start', 350),
    ]);
  });

  test('the start is dated back over the lag of the frame that made it one', () {
    List<VoiceFrame> late(num lagMs) =>
        List.filled(3, VoiceFrame(speech: true, ms: 50, lagMs: lagMs));
    expect(run(late(600)).events, [('start', 750)]);
    expect(run(late(double.nan)).events, [('start', 150)]);
  });

  test('a click is discarded, not an utterance', () {
    final r = run([...frames(true, 100), ...frames(false, 800)]);
    expect(r.events, ['discard']);
    expect(r.endpointer.state, EndpointerState.quiet);
  });

  test('the pause that ends an utterance gets shorter as it gets longer', () {
    expect([0, 2500, 5000, 50000].map(silenceThreshold), [700, 525, 350, 350]);
    // Half a second of thought ends a long utterance and not a short one.
    final pause = frames(false, 500);
    expect(run([...frames(true, 500), ...pause]).events, [('start', 150)]);
    expect(run([...frames(true, 6000), ...pause]).events.last, ('silence', 6000));
  });

  test('a pause within the utterance does not end it, and counts from the beginning again', () {
    final talk = [...frames(true, 500), ...frames(false, 400)];
    expect(run([...talk, ...talk]).events, [('start', 150)]);
  });

  test('an utterance is cut at its longest, and what follows is the next one', () {
    expect(run(frames(true, 2400), const EndpointerOptions(maxUtteranceMs: 1000)).events, [
      ('start', 150),
      ('max-length', 1000),
      ('start', 150),
      ('max-length', 1000),
      ('start', 150),
    ]);
  });

  test('every number can be set, and a nonsense frame is nothing', () {
    const options = EndpointerOptions(
      minSpeechMs: 50,
      silenceMs: 200,
      minSilenceMs: 100,
      shortenOverMs: 1000,
    );
    final r = run([
      const VoiceFrame(speech: true, ms: double.nan),
      const VoiceFrame(speech: true, ms: -50),
      ...frames(true, 50),
      ...frames(false, 200),
    ], options);
    expect(r.events, [('start', 50), ('silence', 50)]);
    expect(silenceThreshold(1000, options), 100);
    // A floor above the threshold does not lengthen it.
    expect(silenceThreshold(9000, const EndpointerOptions(silenceMs: 200, minSilenceMs: 400)), 200);
  });
}
