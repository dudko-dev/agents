# 0.1.0 / 2027-01-02

### :tada: Enhancements
- The first version: the default microphone as 16 kHz mono frames, playback of PCM through the default loudspeaker, echo cancellation with the playback as its reference (and a delay aligner for echoes up to 2 s late), noise suppression, the device list, the system's default followed, device-change events. Nothing holds the caller up: `start()` returns at once and tells the outcome as an event, `stop()` waits half a second at most. `loadAudio()` finds the binary for the system - in the platform's own package (`@dudko.dev/agent-audio-native-<platform>-<arch>`) or in a folder the host names - and throws an `AudioLoadError` with a code where there is none. macOS (Apple silicon, Intel), Windows (x64, Arm), Linux (x64, Arm; glibc, ALSA)
