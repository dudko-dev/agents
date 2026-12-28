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
/// - `read`: the bar as it is, hidden items too (a test reads it).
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
      default:
        result(FlutterMethodNotImplemented)
      }
    }
    self.channel = channel
  }

  private func set(_ menus: [[String: Any]]) {
    guard !menus.isEmpty else { return }
    let bar = NSMenu()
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
    if let last = bar.items.last?.submenu {
      addShortcuts(to: last)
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

  /// The shortcuts with no item in the bar. Flutter's own text fields edit by themselves; a web
  /// view (an MCP app, a preview) and the system's file dialogs take these from the menu alone.
  private func addShortcuts(to menu: NSMenu) {
    let shortcuts: [(String, Selector, NSEvent.ModifierFlags)] = [
      ("z", Selector(("undo:")), [.command]),
      ("z", Selector(("redo:")), [.command, .shift]),
      ("x", #selector(NSText.cut(_:)), [.command]),
      ("c", #selector(NSText.copy(_:)), [.command]),
      ("v", #selector(NSText.paste(_:)), [.command]),
      ("a", #selector(NSText.selectAll(_:)), [.command]),
      ("h", #selector(NSApplication.hide(_:)), [.command]),
      ("h", #selector(NSApplication.hideOtherApplications(_:)), [.command, .option]),
    ]
    for (key, action, modifiers) in shortcuts {
      let item = NSMenuItem(title: "", action: action, keyEquivalent: key)
      item.keyEquivalentModifierMask = modifiers
      item.isHidden = true
      item.allowsKeyEquivalentWhenHidden = true
      menu.addItem(item)
    }
  }

  @objc private func pick(_ sender: NSMenuItem) {
    guard let id = sender.representedObject as? String else { return }
    channel?.invokeMethod("pick", arguments: id)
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
