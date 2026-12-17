// The browser's built-in model (the Prompt API, `engines/prompt_api_web.dart`) as the connect
// screen says it: WHICH model it is - the browser's own, named per browser where the browser is
// known (Chrome's is Gemini Nano, Edge's Phi-4-mini) - and whether it is on this device, as the
// API's `availability()` answers. Pure: the web engine reads the browser, a test gives its own.

/// What `LanguageModel.availability()` answers, and [none] where the browser has no Prompt API.
enum BuiltInAvailability { available, downloadable, downloading, unavailable, none }

/// The API's answer in its words - today's (`available`, `downloadable`, `downloading`,
/// `unavailable`) and the first versions' (`readily`, `after-download`, `no`). Anything else is
/// read as [BuiltInAvailability.unavailable]: never offered as if it could run.
BuiltInAvailability builtInAvailabilityOf(String? answer) => switch (answer) {
  'available' || 'readily' => BuiltInAvailability.available,
  'downloadable' || 'after-download' => BuiltInAvailability.downloadable,
  'downloading' => BuiltInAvailability.downloading,
  _ => BuiltInAvailability.unavailable,
};

/// A browser and the model it carries.
class BrowserModel {
  const BrowserModel(this.browser, this.model);
  final String browser;
  final String model;

  @override
  bool operator ==(Object other) =>
      other is BrowserModel && other.browser == browser && other.model == model;

  @override
  int get hashCode => Object.hash(browser, model);

  @override
  String toString() => '$browser: $model';
}

/// Chrome's built-in model.
const chromeModel = BrowserModel('Chrome', 'Gemini Nano');

/// Edge's built-in model.
const edgeModel = BrowserModel('Edge', 'Phi-4-mini');

/// The browser's model by the browser's own brands (`navigator.userAgentData.brands`), else its
/// user agent - only to NAME the model; whether it runs is the API's answer. Another browser on
/// Chromium (Brave, Opera, Vivaldi) carries neither model: null, and the screen names both.
BrowserModel? browserModelOf({List<String> brands = const [], String userAgent = ''}) {
  if (brands.isNotEmpty) {
    if (brands.contains('Microsoft Edge')) return edgeModel;
    if (brands.contains('Google Chrome')) return chromeModel;
    return null;
  }
  if (userAgent.contains('Edg/')) return edgeModel;
  final others = RegExp(r'OPR/|Opera|Vivaldi|YaBrowser|SamsungBrowser|Brave');
  if (userAgent.contains('Chrome/') && !others.hasMatch(userAgent)) return chromeModel;
  return null;
}

/// What the connect screen asks of the browser's built-in model.
abstract class BuiltInProbe {
  /// The browser and its model, where the browser is known.
  BrowserModel? get browserModel;

  /// Whether the model is on this device ([BuiltInAvailability.none]: no Prompt API). Asking
  /// downloads nothing.
  Future<BuiltInAvailability> availability();
}
