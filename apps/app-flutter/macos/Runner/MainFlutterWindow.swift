import Cocoa
import FlutterMacOS

class MainFlutterWindow: NSWindow, NSWindowDelegate {
  override func awakeFromNib() {
    let flutterViewController = FlutterViewController()
    let windowFrame = self.frame
    self.contentViewController = flutterViewController
    self.setFrame(windowFrame, display: true)
    // The smallest window the screens are laid out for.
    self.contentMinSize = NSSize(width: 400, height: 480)
    self.delegate = self

    RegisterGeneratedPlugins(registry: flutterViewController)
    AppMenu.shared.attach(flutterViewController.engine.binaryMessenger)

    super.awakeFromNib()
  }

  /// Closing the window quits the app (`AppDelegate`): it goes through the quit, so that the app
  /// can ask first - in a window that is still there - while something would be lost.
  func windowShouldClose(_ sender: NSWindow) -> Bool {
    NSApp.terminate(sender)
    return false
  }
}
