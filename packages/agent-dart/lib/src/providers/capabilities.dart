// What is known about a model's inputs: a port of the browser core's
// `providers/capabilities.ts` (`supportsImages`, `supportsPdf`), the same patterns.

import '../llm/model.dart';

final _local = RegExp(r'web-?llm|mlc|browser-ai|transformers|built-?in', caseSensitive: false);
final _localVision = RegExp(
  r'vision|[-_]vl\b|[-_]vl[-_]|llava|smolvlm|moondream|gemma-?3n',
  caseSensitive: false,
);
final _textOnlyModel = RegExp(
  r'gpt-3\.5|o1-mini|o3-mini|deepseek|text-(davinci|embedding)|embedding|babbage|davinci|codestral',
  caseSensitive: false,
);
final _visionProvider = RegExp(
  r'^(google|anthropic|openai|azure|xai|vertex|bedrock|gemini|moonshot|mistral)',
  caseSensitive: false,
);
final _pdfProvider = RegExp(
  r'^(google|anthropic|openai|azure|vertex|bedrock|gemini)',
  caseSensitive: false,
);
final _deepseek = RegExp('deepseek', caseSensitive: false);
final _moonshot = RegExp('moonshot', caseSensitive: false);
final _flash = RegExp('flash', caseSensitive: false);

/// A local / on-device runtime: by its provider id (the TypeScript core's rule), or because the
/// model says so itself ([OnDeviceModel]).
bool _isLocal(LanguageModel model) => model is OnDeviceModel || _local.hasMatch(model.provider);

/// Whether a model accepts image input: true (expected to), false (known not to), null
/// (unknown: the agent tries and turns a provider refusal into a clear error). [model] is a
/// [LanguageModel] or a gateway id string ("provider/model").
bool? supportsImages(Object? model) {
  if (model is String) {
    // JavaScript's `split('/', 2)`: the provider and the next segment only.
    final parts = model.split('/');
    final provider = model.contains('/') ? parts[0] : '';
    final id = model.contains('/') ? parts[1] : model;
    if (_textOnlyModel.hasMatch(id) || _deepseek.hasMatch(provider)) return false;
    return _visionProvider.hasMatch(provider) ? true : null;
  }
  if (model is! LanguageModel) return null;
  final provider = model.provider;
  final id = model.modelId;
  if (_isLocal(model)) return _localVision.hasMatch(id);
  // DeepSeek's Flash line reads images; the rest of DeepSeek is text-only.
  if (_deepseek.hasMatch(provider)) return _flash.hasMatch(id);
  if (_textOnlyModel.hasMatch(id)) return false;
  return _visionProvider.hasMatch(provider) ? true : null;
}

/// Whether a model reads PDF files natively: false for local runtimes and text-only families,
/// true for Gemini, Claude and OpenAI's vision models, null when unknown.
bool? supportsPdf(Object? model) {
  final vision = supportsImages(model);
  if (vision == false) return false;
  final provider = model is String
      ? model.split('/').first
      : (model is LanguageModel ? model.provider : '');
  // A local vision model reads images, not PDFs; Kimi's API takes no PDF parts.
  if (model is OnDeviceModel || _local.hasMatch(provider) || _moonshot.hasMatch(provider)) {
    return false;
  }
  return _pdfProvider.hasMatch(provider) ? true : null;
}
