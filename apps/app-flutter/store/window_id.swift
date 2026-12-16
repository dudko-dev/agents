// The id of the app's main window on macOS (for `screencapture -l<id>`): the largest on-screen
// window of the process named by the first argument ("AI Agent"). Prints nothing and exits 1
// when there is none. Used by .github/workflows/store-screenshots.yml.
import CoreGraphics
import Foundation

let owner = CommandLine.arguments.dropFirst().first ?? "AI Agent"
let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
  as? [[String: Any]] ?? []
var best: (id: Int, area: Double)? = nil
for w in list where (w[kCGWindowOwnerName as String] as? String) == owner {
  guard let id = w[kCGWindowNumber as String] as? Int,
    let b = w[kCGWindowBounds as String] as? [String: Double],
    (w[kCGWindowLayer as String] as? Int) == 0
  else { continue }
  let area = (b["Width"] ?? 0) * (b["Height"] ?? 0)
  if best == nil || area > best!.area { best = (id, area) }
}
guard let found = best else { exit(1) }
print(found.id)
