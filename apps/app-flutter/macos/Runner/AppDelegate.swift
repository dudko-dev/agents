import Cocoa
import FlutterMacOS

@main
class AppDelegate: FlutterAppDelegate {
  override func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
    return true
  }

  override func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool {
    return true
  }
}

/// The menu bar: the menus `lib/app/mac_menu.dart` describes, over its channel.
///
/// - `set` [{title, items: [{id, title, key?, enabled}]}]: the bar becomes these menus; an item
///   without an id is a line. `quit`, `minimize` and `fullScreen` are the system's own actions.
/// - `read`: the bar as it is, with what the system added to it (a test reads it).
/// - `press` {key, code}: whether the bar takes Command and this key (a test asks it).
/// - `pick` id, to Dart: the item the person chose.
final class AppMenu: NSObject {
  static let shared = AppMenu()
  private var channel: FlutterMethodChannel?

  func attach(_ messenger: FlutterBinaryMessenger) {
    let channel = FlutterMethodChannel(name: "dev.dudko.agent/menu", binaryMessenger: messenger)
    channel.setMethodCallHandler { [weak self] call, result in
      switch call.method {
      case "set":
        self?.set(call.arguments as? [[String: Any]] ?? [])
        result(nil)
      case "read":
        result(self?.read())
      case "press":
        result(self?.press(call.arguments as? [String: Any] ?? [:]) ?? false)
      default:
        result(FlutterMethodNotImplemented)
      }
    }
    self.channel = channel
  }

  private func set(_ menus: [[String: Any]]) {
    guard !menus.isEmpty else { return }
    let bar = MenuBar()
    for menu in menus {
      let title = menu["title"] as? String ?? ""
      let submenu = NSMenu(title: title)
      submenu.autoenablesItems = false
      for item in menu["items"] as? [[String: Any]] ?? [] {
        submenu.addItem(make(item))
      }
      let top = NSMenuItem(title: title, action: nil, keyEquivalent: "")
      top.submenu = submenu
      bar.addItem(top)
    }
    // No search field in a menu named Help: the system adds one unless another menu is its help.
    NSApp.helpMenu = NSMenu()
    NSApp.mainMenu = bar
  }

  private func make(_ item: [String: Any]) -> NSMenuItem {
    guard let id = item["id"] as? String else { return .separator() }
    let made = NSMenuItem(
      title: item["title"] as? String ?? "",
      action: #selector(pick(_:)),
      keyEquivalent: item["key"] as? String ?? "")
    made.representedObject = id
    made.isEnabled = item["enabled"] as? Bool ?? true
    switch id {
    case "quit":
      made.action = #selector(NSApplication.terminate(_:))
    case "minimize":
      made.action = #selector(NSWindow.performMiniaturize(_:))
    case "fullScreen":
      made.action = #selector(NSWindow.toggleFullScreen(_:))
      made.keyEquivalent = "f"
      made.keyEquivalentModifierMask = [.command, .control]
    default:
      made.target = self
    }
    return made
  }

  @objc private func pick(_ sender: NSMenuItem) {
    guard let id = sender.representedObject as? String else { return }
    channel?.invokeMethod("pick", arguments: id)
  }

  private func press(_ keys: [String: Any]) -> Bool {
    let key = keys["key"] as? String ?? ""
    guard
      let event = NSEvent.keyEvent(
        with: .keyDown, location: .zero, modifierFlags: .command, timestamp: 0, windowNumber: 0,
        context: nil, characters: key, charactersIgnoringModifiers: key, isARepeat: false,
        keyCode: UInt16(keys["code"] as? Int ?? 0))
    else { return false }
    return NSApp.mainMenu?.performKeyEquivalent(with: event) ?? false
  }

  private func read() -> [[String: Any]] {
    (NSApp.mainMenu?.items ?? []).map { top in
      [
        "title": top.submenu?.title ?? top.title,
        "items": (top.submenu?.items ?? []).map { item in
          [
            "title": item.title, "key": item.keyEquivalent, "enabled": item.isEnabled,
            "hidden": item.isHidden, "line": item.isSeparatorItem,
            "action": item.action.map(NSStringFromSelector) ?? "",
          ]
        },
      ]
    }
  }
}

/// The bar, and the shortcuts that have no item in it. Flutter's own text fields edit by
/// themselves; a web view (an MCP app, a preview) and the system's file dialogs take these from the
/// menu alone. They are in a menu of their own, never shown: the system takes any menu of the bar
/// with Copy and Paste in it, hidden or not, for the Edit menu, and adds AutoFill, Dictation and
/// Emoji & Symbols to its end.
private final class MenuBar: NSMenu {
  private let shortcuts: NSMenu = {
    let menu = NSMenu()
    menu.autoenablesItems = false
    let all: [(String, Selector, NSEvent.ModifierFlags)] = [
      ("z", Selector(("undo:")), [.command]),
      ("z", Selector(("redo:")), [.command, .shift]),
      ("x", #selector(NSText.cut(_:)), [.command]),
      ("c", #selector(NSText.copy(_:)), [.command]),
      ("v", #selector(NSText.paste(_:)), [.command]),
      ("a", #selector(NSText.selectAll(_:)), [.command]),
      ("h", #selector(NSApplication.hide(_:)), [.command]),
      ("h", #selector(NSApplication.hideOtherApplications(_:)), [.command, .option]),
    ]
    for (key, action, modifiers) in all {
      let item = NSMenuItem(title: "", action: action, keyEquivalent: key)
      item.keyEquivalentModifierMask = modifiers
      menu.addItem(item)
    }
    return menu
  }()

  override func performKeyEquivalent(with event: NSEvent) -> Bool {
    super.performKeyEquivalent(with: event) || shortcuts.performKeyEquivalent(with: event)
  }
}
