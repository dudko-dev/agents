// A microphone let go for a while, the rest of the sound kept open (voice turn by turn, while the
// agent works). Where a `GeminiLiveAudio` is not this, it is closed and another one opened.

abstract interface class PausableLiveAudio {
  /// Let the microphone go: nothing is heard until [resumeMicrophone].
  void pauseMicrophone();

  /// Take it again. Fails when it cannot be had.
  Future<void> resumeMicrophone();
}
