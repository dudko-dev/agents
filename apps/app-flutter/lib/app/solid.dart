// When Glass is drawn solid: the system asks for more contrast or for less transparency - the
// app's `@media (prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors:
// active)` (`apps/app/src/app.css`). Flutter reports more contrast itself (`MediaQuery
// .highContrastOf`: iOS' Increase Contrast, Android's high-contrast text, Windows' contrast
// themes, the browser's forced colours); the browser's other two queries are read here. Less
// transparency is not reported by Flutter on a device (iOS / macOS' Reduce Transparency has no
// flag in `AccessibilityFeatures`), so there it is not seen.

export 'solid_stub.dart' if (dart.library.js_interop) 'solid_web.dart';
