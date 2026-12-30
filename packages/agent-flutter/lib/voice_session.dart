/// A hands-free conversation as a store: the session, its parts (the end of a turn, sentences,
/// approvals by voice) and the transport over Google's Live API. An entry of its own, as
/// agent-web-ui's `./voice-session`: a chat without the voice mode imports none of it. It opens
/// neither a microphone nor a connection until the session is started, and it carries no recording
/// plugin and no player: the host gives both (`GeminiLiveAudio`).
library;

export 'src/voice/session/approvals.dart';
export 'src/voice/session/endpointer.dart' hide lagOf;
export 'src/voice/session/gemini_live_audio.dart';
export 'src/voice/session/gemini_live_connection.dart'
    show GeminiLiveConnect, GeminiLiveCredential, GeminiLiveError, GeminiLiveSocket;
export 'src/voice/session/gemini_live_transport.dart';
export 'src/voice/session/sentences.dart';
export 'src/voice/session/session.dart';
export 'src/voice/session/transport.dart';
export 'src/voice/speak.dart' show SpeechAudio, SynthesizeSpeech;
