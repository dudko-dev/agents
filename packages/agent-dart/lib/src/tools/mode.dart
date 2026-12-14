import '../llm/model.dart';

/// 'auto' | 'native' | 'prompted'
typedef ToolMode = String;

// Local / on-device runtimes whose tiny models are unreliable at native function calling and
// JSON-schema output - they default to the prompted path.
final _localRe = RegExp(
  r'web-?llm|mlc|browser-ai|transformers|nano|built-?in',
  caseSensitive: false,
);

/// The tool-calling strategy for a model (`selectToolMode`): an explicit 'native' / 'prompted'
/// wins; 'auto' gives a local / on-device provider the prompted path, a cloud one native. A model
/// that says it runs on the device ([OnDeviceModel]) is local whatever its provider is called.
String selectToolMode(LanguageModel model, [ToolMode mode = 'auto']) {
  if (mode == 'native' || mode == 'prompted') return mode;
  if (model is OnDeviceModel) return 'prompted';
  return _localRe.hasMatch(model.provider) ? 'prompted' : 'native';
}
