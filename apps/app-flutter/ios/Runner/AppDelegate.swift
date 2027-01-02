import AVFoundation
import AuthenticationServices
import Flutter
import UIKit

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  private var signInSheet: McpSignInSheet?
  private var audioRoute: AudioRoute?

  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    signInSheet = McpSignInSheet(messenger: engineBridge.applicationRegistrar.messenger())
    audioRoute = AudioRoute(messenger: engineBridge.applicationRegistrar.messenger())
  }
}

/// What lib/engines/live_audio/headphones.dart asks (Android: MainActivity.kt): whether the sound
/// goes to something worn, which the microphone does not hear.
final class AudioRoute {
  private let channel: FlutterMethodChannel

  init(messenger: FlutterBinaryMessenger) {
    channel = FlutterMethodChannel(name: "dev.dudko.agent/audio", binaryMessenger: messenger)
    channel.setMethodCallHandler { call, result in
      guard call.method == "headphones" else {
        result(FlutterMethodNotImplemented)
        return
      }
      let worn: Set<AVAudioSession.Port> = [
        .headphones, .bluetoothA2DP, .bluetoothHFP, .bluetoothLE, .usbAudio,
      ]
      let outputs = AVAudioSession.sharedInstance().currentRoute.outputs
      result(outputs.contains { worn.contains($0.portType) })
    }
  }
}

/// The MCP sign-in's sheet on iOS 16.4 to 17.3 (lib/sign_in_sheet.dart): the authorization page in
/// an ASWebAuthenticationSession that watches for NO callback (`callbackURLScheme: nil`), so the
/// session never finishes by itself - the answer goes to the app's loopback listener on
/// 127.0.0.1, and the app then closes the sheet (`close`). The person's Cancel answers `open` with
/// CANCELED. One sheet at a time; https pages only.
final class McpSignInSheet: NSObject, ASWebAuthenticationPresentationContextProviding {
  private let channel: FlutterMethodChannel
  private var session: ASWebAuthenticationSession?
  private var pending: FlutterResult?

  init(messenger: FlutterBinaryMessenger) {
    channel = FlutterMethodChannel(name: "dev.dudko.agent/mcp-sign-in-sheet", binaryMessenger: messenger)
    super.init()
    channel.setMethodCallHandler { [weak self] call, result in
      self?.handle(call, result: result)
    }
  }

  private func handle(_ call: FlutterMethodCall, result: @escaping FlutterResult) {
    switch call.method {
    case "open":
      guard let args = call.arguments as? [String: Any],
        let text = args["url"] as? String,
        let url = URL(string: text),
        url.scheme == "https"
      else {
        result(FlutterError(code: "BAD_URL", message: "an https page only", details: nil))
        return
      }
      guard pending == nil else {
        result(FlutterError(code: "BUSY", message: "a sign-in sheet is shown already", details: nil))
        return
      }
      pending = result
      let session = ASWebAuthenticationSession(url: url, callbackURLScheme: nil) {
        [weak self] _, error in
        DispatchQueue.main.async { self?.finished(error) }
      }
      session.presentationContextProvider = self
      self.session = session
      if !session.start() {
        self.session = nil
        pending = nil
        result(FlutterError(code: "NOT_STARTED", message: "the sign-in sheet could not be shown", details: nil))
      }
    case "close":
      let open = pending
      pending = nil
      session?.cancel()
      session = nil
      open?(nil)
      result(nil)
    default:
      result(FlutterMethodNotImplemented)
    }
  }

  /// The session ended by itself: the person's Cancel (or an error). After `close` nothing waits.
  private func finished(_ error: Error?) {
    guard let open = pending else { return }
    pending = nil
    session = nil
    if let error = error as? ASWebAuthenticationSessionError, error.code == .canceledLogin {
      open(FlutterError(code: "CANCELED", message: "the sign-in sheet was closed", details: nil))
    } else {
      open(FlutterError(code: "FAILED", message: error?.localizedDescription ?? "the sign-in sheet ended", details: nil))
    }
  }

  func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
    let windows = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap { $0.windows }
    return windows.first { $0.isKeyWindow } ?? windows.first ?? ASPresentationAnchor()
  }
}
