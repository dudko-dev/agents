import AVFoundation

#if os(iOS)
  import Flutter
#else
  import FlutterMacOS
#endif

/// The `dev.dudko.agent/tts` channel on iOS and macOS: one text at a time on an
/// `AVSpeechSynthesizer`. The audio session is the app's: nothing here configures or activates it.
public class DudkoTtsPlugin: NSObject, FlutterPlugin, AVSpeechSynthesizerDelegate {
  private let channel: FlutterMethodChannel
  private let synthesizer = AVSpeechSynthesizer()

  /// The text being read and the answer its call waits for.
  private var current: (id: Int, utterance: AVSpeechUtterance, result: FlutterResult)?

  private init(channel: FlutterMethodChannel) {
    self.channel = channel
    super.init()
    synthesizer.delegate = self
  }

  public static func register(with registrar: FlutterPluginRegistrar) {
    #if os(iOS)
      let messenger = registrar.messenger()
    #else
      let messenger = registrar.messenger
    #endif
    let channel = FlutterMethodChannel(name: "dev.dudko.agent/tts", binaryMessenger: messenger)
    registrar.addMethodCallDelegate(DudkoTtsPlugin(channel: channel), channel: channel)
  }

  public func handle(_ call: FlutterMethodCall, result: @escaping FlutterResult) {
    let arguments = call.arguments as? [String: Any] ?? [:]
    switch call.method {
    case "voices":
      result(
        AVSpeechSynthesisVoice.speechVoices().map { ["name": $0.name, "locale": $0.language] })
    case "speak":
      guard let id = arguments["id"] as? Int, let text = arguments["text"] as? String else {
        return result(
          FlutterError(code: "tts", message: "speak needs an id and a text", details: nil))
      }
      speak(
        id: id, text: text, voice: arguments["voice"] as? [String: String],
        language: arguments["language"] as? String, result: result)
    case "stop":
      stop()
      result(nil)
    case "speaking":
      if let current, current.id == arguments["id"] as? Int {
        result(synthesizer.isSpeaking)
      } else {
        result(false)
      }
    default:
      result(FlutterMethodNotImplemented)
    }
  }

  private func speak(
    id: Int, text: String, voice: [String: String]?, language: String?,
    result: @escaping FlutterResult
  ) {
    stop()
    // Nothing to read: the synthesizer may report nothing for it.
    if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return result(nil) }
    let utterance = AVSpeechUtterance(string: text)
    utterance.voice = chosen(voice: voice, language: language)
    current = (id, utterance, result)
    synthesizer.speak(utterance)
  }

  /// Stops what is read and answers its call at once: the synthesizer's report comes later.
  private func stop() {
    if let current { finish(current.utterance) }
    synthesizer.stopSpeaking(at: .immediate)
  }

  private func finish(_ utterance: AVSpeechUtterance) {
    guard let current, current.utterance === utterance else { return }
    self.current = nil
    current.result(nil)
  }

  /// The voice of that name and locale, else one of the language, else the system's own.
  private func chosen(voice: [String: String]?, language: String?) -> AVSpeechSynthesisVoice? {
    let voices = AVSpeechSynthesisVoice.speechVoices()
    // One name comes in several qualities: the best of them.
    if let voice,
      let found =
        voices
        .filter({ $0.name == voice["name"] && $0.language == voice["locale"] })
        .max(by: { $0.quality.rawValue < $1.quality.rawValue })
    {
      return found
    }
    if let language {
      let prefix = language.lowercased() + "-"
      if let found = AVSpeechSynthesisVoice(language: language)
        ?? voices.first(where: { $0.language.lowercased().hasPrefix(prefix) })
      {
        return found
      }
    }
    return AVSpeechSynthesisVoice(language: AVSpeechSynthesisVoice.currentLanguageCode())
  }

  public func speechSynthesizer(
    _ synthesizer: AVSpeechSynthesizer, didStart utterance: AVSpeechUtterance
  ) {
    DispatchQueue.main.async {
      guard let current = self.current, current.utterance === utterance else { return }
      self.channel.invokeMethod("start", arguments: ["id": current.id])
    }
  }

  public func speechSynthesizer(
    _ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance
  ) {
    DispatchQueue.main.async {
      #if os(iOS)
        self.releaseSession()
      #endif
      self.finish(utterance)
    }
  }

  public func speechSynthesizer(
    _ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance
  ) {
    DispatchQueue.main.async { self.finish(utterance) }
  }

  #if os(iOS)
    /// After a text read to the end, a session that ducks or interrupts other audio is let go, so
    /// that the other audio comes back.
    private func releaseSession() {
      let session = AVAudioSession.sharedInstance()
      let others: AVAudioSession.CategoryOptions = [
        .duckOthers, .interruptSpokenAudioAndMixWithOthers,
      ]
      if !others.subtracting(.mixWithOthers).isDisjoint(with: session.categoryOptions) {
        // Refused while something else (a recording) holds the session.
        try? session.setActive(false, options: .notifyOthersOnDeactivation)
      }
    }
  #endif
}
