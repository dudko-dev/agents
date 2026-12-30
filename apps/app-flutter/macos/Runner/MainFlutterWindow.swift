import Cocoa
import FlutterMacOS

class MainFlutterWindow: NSWindow {
  override func awakeFromNib() {
    let flutterViewController = FlutterViewController()
    let windowFrame = self.frame
    self.contentViewController = flutterViewController
    self.setFrame(windowFrame, display: true)
    // The smallest window the screens are laid out for.
    self.contentMinSize = NSSize(width: 400, height: 480)

    RegisterGeneratedPlugins(registry: flutterViewController)
    AppMenu.shared.attach(flutterViewController.engine.binaryMessenger)

    super.awakeFromNib()
  }
}
