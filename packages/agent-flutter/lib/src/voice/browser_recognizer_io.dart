import 'speech_types.dart';

/// The platform's built-in recognizer: none off the web - this package links no speech plugin
/// and asks for no microphone permission. A host gives its own (`createRecognizer`).
SpeechRecognizerLike Function()? browserRecognizer() => null;
