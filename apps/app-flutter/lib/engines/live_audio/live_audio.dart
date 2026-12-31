// ENGINE CHOICE (the app's): the microphone and the loudspeaker of a voice conversation with Gemini
// Live (`GeminiLiveAudio`, the package's seam) on this platform. `dudko_agent_flutter` links no
// recording plugin and no player: they live here.
//
// - the web: the page's own Web Audio, as the web package has it (`live_audio_web.dart`);
// - elsewhere (`live_audio_native.dart`): the microphone by `record`, streamed, with the system's
//   echo cancellation (Linux by `parecord`, so that PulseAudio is asked for its own), and the sound
//   by the system's own player for raw samples (`pcm_player*.dart`): nothing else is linked.
//
// Nothing here opens a microphone before `open()`, which only `VoiceSession.start()` calls, and no
// sound is written to disk.
export 'live_audio_web.dart' if (dart.library.io) 'live_audio_native.dart';
