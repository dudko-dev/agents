/// A hands-free conversation as a store: the session, its parts (the end of a turn, sentences,
/// approvals by voice), its two transports (Google's Live API; speech-to-text, an answer and
/// text-to-speech) and the conversation that drives a chat ([VoiceChat]). An entry of its own, as
/// agent-web-ui's `./voice-session`: a chat without the voice mode imports none of it. It opens
/// neither a microphone nor a connection until the session is started, and it carries no recording
/// plugin and no player: the host gives both (`GeminiLiveAudio`, `VoiceInput`, `SpeechAudioPlayer`).
library;

export 'src/voice/session/addressed.dart' show cleanAssistantName, voiceAddressedMs;
export 'src/voice/session/approvals.dart';
export 'src/voice/session/autopilot.dart';
export 'src/voice/session/chained_transport.dart';
export 'src/voice/session/chat.dart';
export 'src/voice/session/chat_words.dart';
export 'src/voice/session/choose.dart';
export 'src/voice/session/detector.dart';
export 'src/voice/session/echo_gate.dart';
export 'src/voice/session/echo_reference.dart' show EchoReferenceSound, wavSamples;
export 'src/voice/session/endpointer.dart' hide lagOf;
export 'src/voice/session/gemini_live_audio.dart';
export 'src/voice/session/gemini_live_connection.dart'
    show GeminiLiveConnect, GeminiLiveCredential, GeminiLiveError, GeminiLiveSocket;
export 'src/voice/session/gemini_live_transport.dart';
export 'src/voice/session/level.dart' show levelOfDb, levelOfRms;
export 'src/voice/session/opening.dart';
export 'src/voice/session/read_position.dart';
export 'src/voice/session/reply_question.dart';
export 'src/voice/session/sentences.dart';
export 'src/voice/session/session.dart';
export 'src/voice/session/speech_queue.dart';
export 'src/voice/session/task_words.dart' show VoiceTaskEnd, VoiceTaskNews;
export 'src/voice/session/tasks_view.dart';
export 'src/voice/session/tasks.dart'
    show VoiceChatTask, VoiceTaskRun, VoiceTasksModel, VoiceTasksOptions, geminiFunctionsOf;
export 'src/voice/session/transport.dart';
export 'src/voice/session/turns.dart';
export 'src/voice/session/view.dart';
export 'src/voice/session/words_catalog.dart';
export 'src/voice/recognizer.dart' show TranscribeAudio;
export 'src/voice/record.dart' show MicError, MicProblem, RecordedAudio, Recording;
export 'src/voice/speak.dart'
    show
        DuckableSound,
        FadingSound,
        ReadAloudState,
        SpeakText,
        SpeechAudio,
        SpeechAudioPlayer,
        SpeechPlayback,
        SynthesizeSpeech,
        TimedSound,
        rampVolume,
        voiceFadeOutMs;
