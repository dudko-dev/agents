// Pictures as the app makes them (Settings → Images; `apps/app/src/models/image.ts`, each
// provider's `image`, `agent/instructions.ts`' picture rules): a connected provider's image model
// makes a picture with the person's own key, through the core's `generate_image`
// (`config.media`), at most four a run. Which provider, which of its models, and what the
// assistant does when asked for a picture (ask, generate, draw) are the person's.
//
// The demo has Google AI's and OpenAI's image models - the ones the Dart core builds
// (`media_models.dart`) -, those of the person's own servers (the models a server's listing says
// make pictures), the Workers AI ones of their Cloudflare AI Gateway (`gateway_media.dart`), and
// pictures ON THIS DEVICE (`../pictures/`: the app's model of pictures that
// runs on the processor, `device`). The app's OpenRouter images are not here.
//
// The key: the image model reads the provider's key from the vault at each call, bound to that
// provider and its endpoint ([ImageKeyStore]) - the chat's scoped credentials do not answer it.

import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show ProviderCredentialStore;

/// What the assistant does when the person asks for a picture (`settings.pictures`).
const pictureChoices = ['ask', 'generate', 'draw'];

/// A run makes at most this many images (`MAX_IMAGES_PER_RUN`): each is paid with the key.
const maxImagesPerRun = 4;

/// How a provider makes pictures (`ProviderDef.image`): which of its models do, the app's order,
/// which take reference pictures.
class ProviderImages {
  const ProviderImages({required this.isImage, required this.rank, required this.references});
  final bool Function(ModelInfo m) isImage;
  final List<num> Function(ModelInfo m) rank;
  final bool Function(ModelInfo m) references;
}

/// `versionOfId`: the first number (and its minor) of an id without its vendor.
List<num> _versionOfId(String id) {
  final m = RegExp(r'(\d+)(?:\.(\d+))?').firstMatch(id.replaceFirst(RegExp(r'^.*/'), ''));
  return m == null ? [0, 0] : [int.parse(m[1]!), int.parse(m[2] ?? '0')];
}

final _geminiImage = RegExp(r'^gemini-.*image');

/// The providers that make pictures here, in the app's words about each.
final Map<String, ProviderImages> providerImages = {
  // A released model before a preview; Flash (the everyday one) before Flash-Lite before Pro
  // (several times the price); then the newest. A Gemini image model takes reference pictures.
  'google': ProviderImages(
    isImage: (m) => _geminiImage.hasMatch(m.id),
    rank: (m) => [
      RegExp('preview|exp').hasMatch(m.id) ? 0 : 1,
      m.id.contains('flash-lite')
          ? 2
          : m.id.contains('flash')
          ? 3
          : 1,
      ..._versionOfId(m.id),
    ],
    references: (m) => _geminiImage.hasMatch(m.id),
  ),
  // GPT Image before DALL·E; the full model before its mini; then the newest. GPT Image takes
  // reference pictures (the edits endpoint); DALL·E does not.
  'openai': ProviderImages(
    isImage: (m) => RegExp('^(gpt-image-|dall-e-)').hasMatch(m.id),
    rank: (m) => [
      m.id.startsWith('gpt-image-') ? 2 : 1,
      RegExp('mini|nano').hasMatch(m.id) ? 0 : 1,
      ..._versionOfId(m.id),
    ],
    references: (m) => m.id.startsWith('gpt-image-'),
  ),
  // The gateway's: the model typed on its form, then the built-in ones in their order. No
  // reference pictures.
  gatewayProvider: ProviderImages(
    isImage: (m) => m.image,
    rank: (m) => [m.preferred ? 1 : 0, -gatewayPictureModels.indexOf(workersModelOf(m.id) ?? '')],
    references: (_) => false,
  ),
};

/// The providers that can make pictures here (the settings' allowed values, with the person's
/// servers).
final imageProviderIds = providerImages.keys.toList();

/// A server's: the models its listing says make pictures (found by their id, or named on its
/// form), reference pictures only on the person's word. An address it answers with is not read:
/// only a picture in the answer itself.
final _serverImages = ProviderImages(
  isImage: (m) => m.image,
  rank: (m) => _versionOfId(m.id),
  references: (m) => m.imageEdits,
);

ProviderImages? _imagesOf(String provider) =>
    isServerProvider(provider) ? _serverImages : providerImages[provider];

/// Whether a provider can make pictures here at all (`canMakeImages`).
bool canMakeImages(String provider) => _imagesOf(provider) != null;

/// The models of a listing that make pictures (`imageModels`).
List<ModelInfo> imageModels(String provider, List<ModelInfo> models) {
  final images = _imagesOf(provider);
  return images == null
      ? const []
      : [
          for (final m in models)
            if (images.isImage(m)) m,
        ];
}

int _compare(List<num> a, List<num> b) {
  final n = a.length > b.length ? a.length : b.length;
  for (var i = 0; i < n; i++) {
    final d = (i < b.length ? b[i] : 0) - (i < a.length ? a[i] : 0);
    if (d != 0 && !d.isNaN) return d > 0 ? 1 : -1;
  }
  return 0;
}

/// The image model of a provider, from its listing: the person's choice while the listing has
/// it, else the provider's best (`pickImageModel`). Null when the key lists no image model.
({ModelInfo model, bool chosen})? pickImageModel(
  String provider,
  List<ModelInfo> models, [
  String? override,
]) {
  final images = _imagesOf(provider);
  if (images == null) return null;
  final candidates = imageModels(provider, models);
  final chosen = override == null ? null : candidates.where((m) => m.id == override).firstOrNull;
  if (chosen != null) return (model: chosen, chosen: true);
  final sorted = [...candidates]
    ..sort((a, b) {
      final c = _compare(images.rank(a), images.rank(b));
      return c != 0 ? c : a.id.compareTo(b.id);
    });
  return sorted.isEmpty ? null : (model: sorted.first, chosen: false);
}

/// Whether the image model takes reference pictures with the prompt (`imagesTakeReferences`).
bool imagesTakeReferences(String? provider, ModelInfo? model) {
  final images = provider == null ? null : _imagesOf(provider);
  return images != null && model != null && images.isImage(model) && images.references(model);
}

/// The provider that makes pictures (`resolveImageProvider`): none while pictures are off; the
/// person's choice while it can; the chat's provider when it can; else the first connected one.
String? resolveImageProvider({
  required bool enabled,
  required String? chosen,
  required String? operator,
  required List<String> connected,
}) {
  if (!enabled) return null;
  final able = connected.where(canMakeImages).toList();
  if (chosen != null && able.contains(chosen)) return chosen;
  if (operator != null && able.contains(operator)) return operator;
  return able.firstOrNull;
}

/// The image model in use: its provider (`device`: the model of pictures on this device), its id,
/// its name in the instruction, references.
typedef ImageChoice = ({String provider, String modelId, String label, bool references});

/// The provider value of pictures on this device.
const deviceImageProvider = 'device';

/// The vault as the image model may use it: the ONE key of the image model's spec, bound to its
/// provider type and endpoint (`keyFor`). Any other ref gets nothing.
class ImageKeyStore implements CredentialStore {
  ImageKeyStore(this.keys, this.spec);
  final ProviderCredentialStore keys;
  final ProviderModelSpec spec;

  @override
  Future<String?> getApiKey(String credentialRef) async {
    if (credentialRef != spec.credentialRef) return null;
    return keys.keyFor(credentialRef, providerType: spec.providerType, baseURL: spec.baseURL);
  }
}

// ── the instruction (`agent/instructions.ts`) ──

/// What generate_image is and how a refusal is retried (`GENERATE_SENTENCE`).
const generateSentence =
    'generate_image, when you have it, makes a picture from a description and may cost the user '
    'money each time: make one only when asked. When it fails, its error says why. If the '
    "provider's content policy refused the request (it often refuses a name, not the picture), try "
    'ONCE more with the prompt reworded - describe the subject without names of real people, '
    'brands or franchise characters and without violent wording - and tell the user you reworded '
    'it and the prompt you used. Never retry any other failure (no quota, no image returned, an '
    'error), and never make a third attempt.';

/// The picture lines of the app's files section: what generate_image is, and the drawing when
/// there is none or it failed for good (an SVG file in /media).
String picturesLines({required bool runJs}) =>
    '- $generateSentence\n'
    '- When the user asks for a picture and you have no generate_image, or generate_image failed '
    'for good (refused again after the reworded attempt, no quota for images on this key, no '
    'image came back): say in one sentence why a generated picture could not be made, then draw '
    'it yourself as a vector illustration - an SVG file written with fs_write into /media (a '
    'valid document: the xmlns attribute, a viewBox, every tag closed; shapes, paths, gradients '
    'and text only - no script, no external link, no embedded bitmap'
    '${runJs ? '; you may check the markup with run_js' : ''}). Say plainly that it is an '
    'illustration you drew, not a generated image, and that you have not seen it rendered; offer '
    'to change it. If the user wants a photo or a generated image and nothing else, do not draw: '
    'say that it cannot be made here and why.\n';

/// The files lines with Files OFF (the app's `NO_FILES_LINES`, Settings → Tools):
/// no file tool, no file kept - an attachment is in the message only -, no picture drawn as a
/// file. (Its sentence about an attached PDF comes with the demo's PDF reader.)
const noFilesLines =
    "- Files are switched off in the user's settings: what they attach reaches you in their "
    'message only and is not kept, and you have no tools to list, read or save files. When they '
    'want something as a file, give its content in your answer and say that files are off in '
    'Settings → Tools.\n'
    '- $generateSentence\n'
    '- When the user asks for a picture and you have no generate_image, or generate_image failed '
    'for good (refused again after the reworded attempt, no quota for images on this key, no '
    'image came back): say in one sentence why a picture could not be made. You cannot draw one '
    'here: drawing writes a file, and files are off.\n';

/// With Files off a picture is never drawn (that writes a file): generate_image makes it,
/// without asking how - whatever the picture setting (the app's `noFilesPictureRule`). Empty
/// without an image model.
String noFilesPictureRule(String? imageModel) => imageModel == null
    ? ''
    : '- When the user asks for a picture, make it with generate_image (the image model '
          '${_modelName(imageModel)}) without asking how.';

/// With Files off an attached picture is not kept: there is no path to pass (the app's
/// `NO_FILES_REFERENCE_LINE`).
const noFilesReferenceLine =
    '- Pictures the user attaches are not kept as files here (files are off), so generate_image '
    'cannot take one as a reference: when the user wants a generated picture of themselves or of '
    'something in a photo they gave you, say before you make it that it will be made from a '
    'description and will not look like their photo.';

/// The name of the image model as the instruction gives it (`modelName`).
String _modelName(String name) {
  final one = name.replaceAll(RegExp(r'\s+'), ' ');
  return jsonEncode(one.length > 80 ? one.substring(0, 80) : one);
}

/// The model of pictures on THIS device: what it makes and how to ask it - one fixed sentence,
/// only while it is the image model (the app's `DEVICE_PICTURE_LINE`).
const devicePictureLine =
    "- The image model of this device (generate_image's default) makes one small square picture "
    '(384, 512 or 1024 pixels a side, by the model on this device) and takes a few minutes; it '
    'takes no size, aspect ratio or reference picture - say so when the user wants another shape '
    'or size. Write its prompt in English (the model understands English best), a short concrete '
    'description of what is seen and its style, even when the user writes in another language.';

/// What the assistant does when the person asks for a picture (`pictureRule`, a provider's image
/// model or the one on this device - [device]): one fixed sentence per choice and model. Empty
/// without an image model. [asks]: the run has `ask_user` (Settings → Tools → Questions to you).
String pictureRule(String choice, String? imageModel, {bool device = false, bool asks = true}) {
  if (imageModel == null) return '';
  final model = _modelName(imageModel);
  final made = device
      ? 'made on this device by the image model $model; it takes a few minutes and costs nothing'
      : "made by the image model $model with their key; it uses that key's image quota";
  return switch (choice) {
    'generate' =>
      '- When the user asks for a picture, make it with generate_image (the image model $model) '
          'without asking how. Draw it as SVG instead only when they ask for a drawing, an SVG or '
          'a vector, or when generate_image failed for good.',
    'draw' =>
      '- When the user asks for a picture, do not ask how: draw it yourself as SVG the way the '
          'rule above says (an SVG file in /media), without the sentence about why a generated '
          "picture could not be made - drawing is the user's setting. Use generate_image (the "
          'image model $model) only when they ask in so many words for a generated image or a '
          'photo.',
    // With no question card there is nobody to ask: draw, which costs nothing, and say so.
    _ when !asks =>
      '- When the user asks for a picture and has not said how it should be made, draw it '
          'yourself as SVG the way the rule above says (an SVG file in /media), without asking and '
          'without the sentence about why a generated picture could not be made, and say in a few '
          'words that it can also be generated ($made). Use generate_image when they ask for a '
          'generated image or a photo.',
    _ =>
      '- When the user asks for a picture and has not said how it should be made, ask them ONCE '
          'with ask_user before making anything: one short question in their language with two '
          'options - "Generate an image" (description: $made) and "Draw it as SVG" (description: '
          'a vector illustration you draw; no image quota) - both labels in their language. Then '
          'do what they chose. Remember the choice for the rest of the conversation and do not '
          'ask again: say in your answer which way you made it. That choice is between generating '
          'and drawing only - never a choice of an image model: when the user asks for a model or '
          'a kind of model, the image-model rule decides. If they skip the question or do not '
          'answer, draw it as SVG. When they chose drawing, draw it yourself as SVG the way the '
          'rule above says (an SVG file in /media), without the sentence about why a generated '
          'picture could not be made. If they already said how - a photo or a generated image, or '
          'a drawing, an SVG or a vector - do that without asking.',
  };
}

/// What the assistant does with the person's own picture (`referenceRule`): by whether the image
/// model takes reference pictures. Empty without an image model.
String referenceRule(String? imageModel, bool references) {
  if (imageModel == null) return '';
  final model = _modelName(imageModel);
  return references
      ? '- When the user wants a generated picture of themselves, of someone or something in a '
            'picture they gave you (a photo they attached, a picture in the workspace), or one '
            '"like this": pass that picture\'s path in generate_image\'s images (an attached '
            'picture is saved in /attachments - the message names the path) and say in the prompt '
            'what to take from it ("the man in the picture, riding a dinosaur"). The image model '
            '$model sees the picture: never describe their face or their thing in words instead of '
            'passing it. Pass a picture only when it belongs in the result.'
      : '- The image model $model takes no reference pictures: it works from words alone. When '
            'the user wants a generated picture of themselves or of something in a photo they '
            'gave you, say before you make it that it will be made from a description and will '
            'not look like their photo; never say it was made from their picture.';
}

/// The pictures part of the instruction: the lines about generate_image and drawing, then - with
/// an image model - the rule of the setting and the one about the person's own pictures. With
/// Files off ([files] false): the app's files-off lines and rules - nothing drawn, no reference.
String imagesInstruction({
  required String choice,
  ImageChoice? image,
  required bool runJs,
  bool files = true,
  bool asks = true,
}) {
  final device = image?.provider == deviceImageProvider;
  final rules = files
      ? [
          pictureRule(choice, image?.label, device: device, asks: asks),
          if (device) devicePictureLine,
          referenceRule(image?.label, image?.references ?? false),
        ]
      : [
          noFilesPictureRule(image?.label),
          if (device) devicePictureLine,
          if (image != null) noFilesReferenceLine,
        ];
  final lines = files ? picturesLines(runJs: runJs) : noFilesLines;
  return '$lines${rules.where((r) => r.isNotEmpty).map((r) => '$r\n').join()}'.trimRight();
}
