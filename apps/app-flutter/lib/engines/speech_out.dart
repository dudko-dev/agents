// ENGINE CHOICE (the demo's): what reads the answers aloud on this platform - the device's voices
// and the player of a provider's voice. On the web the package's own `speechSynthesis` and the
// browser's <audio> (audioplayers); elsewhere `speech_out_native.dart` (dudko_agent_flutter_tts,
// spd-say on Linux, audioplayers through a file the player deletes). Picked by a conditional export: the web
// build compiles nothing of `dart:io`.
export 'speech_out_web.dart' if (dart.library.io) 'speech_out_native.dart';
