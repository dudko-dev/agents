import 'speak.dart';

/// The platform's built-in speech synthesis: none off the web - this package links no speech
/// plugin. A host gives its own [DeviceSpeechEngine].
DeviceSpeechEngine? browserSpeechEngine() => null;
