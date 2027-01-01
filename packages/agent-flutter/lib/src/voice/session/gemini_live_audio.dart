// The microphone and the loudspeaker of the Gemini Live transport, as a seam: raw PCM both ways
// (agent-web-ui's `GeminiLiveAudio` in `voice/gemini-live-audio.ts`). The host gives it: this
// package links no recording plugin and no audio player.

import 'dart:typed_data';

import '../speak.dart' show FadingSound, SpeechAudio;

/// What the Live API hears: 16-bit PCM, mono, at this rate.
const geminiLiveInputRate = 16000;

/// What it speaks.
const geminiLiveOutputRate = 24000;

/// One object is one session's sound. One that is a [FadingSound] too dies away when the person
/// speaks over it, instead of stopping: like [silence], with what sounds turned down over the time,
/// and what is played afterwards not touched by it. Without it the transport calls [silence].
abstract class GeminiLiveAudio {
  /// Open the microphone and hand on what it hears, all of it, silence too, in pieces of some 40 ms
  /// at 16 kHz. Called inside the person's tap; may be closed while it is pending. Without echo
  /// cancellation the agent hears itself and stops. [onLost]: the microphone was lost - also when
  /// the system stops the sound and it does not come back: never an open microphone that hears
  /// nothing.
  Future<void> open({
    required void Function(Int16List pcm) onAudio,
    required void Function(Object error) onLost,
  });

  /// Play at 24 kHz, right after what was given before. A network brings the pieces unevenly: a
  /// player begins a little after the first of them, and gives itself more time once the sound ran
  /// out in the middle of an answer. When, `VoiceLead` says: one for each player, asked for every
  /// piece with where the last one ends and what the output's clock is.
  void play(Int16List pcm);

  /// How much of what was given since the last [silence] has been HEARD, in ms.
  num playedMs();

  /// Stop the sound at once and forget the rest.
  void silence();

  /// A provider's audio file as PCM at 24 kHz; needed for `synthesize` only.
  Future<Int16List> decode(SpeechAudio audio) =>
      Future.error(UnsupportedError('This audio cannot decode what synthesize gives'));

  /// Let the microphone and everything else go, at once.
  void close();
}
