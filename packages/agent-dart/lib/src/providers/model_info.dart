// What a provider's listing says of its models, normalised (the app's `providers/types.ts`):
// `ModelInfo`, `Listing`, the provider ids (a built-in provider, or one of the person's own
// servers `local:<id>`) and the listing's errors in words (`providers/errors.ts`).

import '../models/data.g.dart' as data;

/// The kinds of provider (`PROVIDER_KINDS`): every one a provider of its own but `local` - the
/// person's own OpenAI-compatible servers, each `local:<id>` - and `device` (a model on this
/// device: the app's `webllm`, the Dart core's `OnDeviceRuntime`).
const List<String> providerKinds = data.providerKinds;

/// The built-in providers, one of a kind (every kind but `local`).
final List<String> builtinProviders = [
  for (final k in providerKinds)
    if (k != 'local') k,
];

/// The providers whose models run on this device (no key; ranked as free and small).
const List<String> onDeviceProviders = data.onDeviceProviders;

/// Whether [value] is one of the person's servers as a provider (`local:<id>`).
bool isServerProvider(Object? value) =>
    value is String &&
    value.startsWith('local:') &&
    data.serverIdPattern.hasMatch(value.substring(6));

/// The server's own id of `local:<id>`.
String serverIdOf(String provider) => provider.substring(6);

/// The provider of a server's id.
String serverProvider(String serverId) => 'local:$serverId';

/// A provider's kind: its own id, or `local` for every one of the person's servers.
String kindOf(String provider) => isServerProvider(provider) ? 'local' : provider;

/// Whether [value] is a provider id: a built-in one or a server's.
bool isProviderId(Object? value) =>
    isServerProvider(value) || (value is String && builtinProviders.contains(value));

bool isOnDeviceProvider(String provider) => onDeviceProviders.contains(provider);

/// One model as a provider's listing describes it, normalised (`ModelInfo`). `toJson()` is the
/// TypeScript object: the fields that are not known are left out.
class ModelInfo {
  const ModelInfo({
    required this.id,
    required this.label,
    required this.tools,
    this.contextWindow,
    this.windowAssumed = false,
    this.listedNoTools = false,
    this.listedNonChat = false,
    this.price,
    this.created,
    this.embedding = false,
    this.image = false,
    this.imageEdits = false,
    this.speech = false,
    this.named = false,
    this.preferred = false,
    this.gone = false,
    this.vision,
    this.audio = false,
    this.audioPrice,
  });

  /// The id the provider's API takes.
  final String id;

  /// What a person reads (the listing's display name, else the id).
  final String label;

  /// Input window in tokens, when the listing says (or the data knows it).
  final int? contextWindow;

  /// [contextWindow] is a conservative guess (a server that names none).
  final bool windowAssumed;

  /// The listing itself says the model takes no tools.
  final bool listedNoTools;

  /// The listing itself says it is no chat model.
  final bool listedNonChat;

  /// US dollars per million tokens, when the listing says.
  final ({num input, num output})? price;

  /// When the model was published (ms since the epoch), when the listing says.
  final int? created;

  /// Whether it calls tools natively.
  final bool tools;

  /// An embedding model (never a chat model).
  final bool embedding;

  /// It makes images (never a chat model).
  final bool image;

  /// An image model that also takes reference pictures (a server, on the person's word).
  final bool imageEdits;

  /// The person named it in their server's form (its image or speech model): a pick of theirs,
  /// in use whatever their choice of the server's models says. On a gateway: also a model the app
  /// calls natively (pictures, speech, speech to text).
  final bool named;

  /// The app's pick before any other of its kind: the picture model typed in a gateway's form.
  final bool preferred;

  /// A run found it gone or gated though the listing names it: Auto picks it only when there is
  /// no other; a choice of the person's may still name it.
  final bool gone;

  /// It reads text aloud (a server's).
  final bool speech;

  /// Whether it reads images, where known.
  final bool? vision;

  /// It takes audio and writes text (OpenRouter's input modalities).
  final bool audio;

  /// Its audio input's price per million, where the listing says.
  final num? audioPrice;

  ModelInfo copyWith({String? id, int? contextWindow, bool? vision, int? created, bool? gone}) =>
      ModelInfo(
        id: id ?? this.id,
        label: label,
        tools: tools,
        contextWindow: contextWindow ?? this.contextWindow,
        windowAssumed: windowAssumed,
        listedNoTools: listedNoTools,
        listedNonChat: listedNonChat,
        price: price,
        created: created ?? this.created,
        embedding: embedding,
        image: image,
        imageEdits: imageEdits,
        speech: speech,
        named: named,
        preferred: preferred,
        gone: gone ?? this.gone,
        vision: vision ?? this.vision,
        audio: audio,
        audioPrice: audioPrice,
      );

  Map<String, Object?> toJson() => {
    'id': id,
    'label': label,
    if (contextWindow != null) 'contextWindow': contextWindow,
    if (windowAssumed) 'windowAssumed': true,
    if (listedNoTools) 'listedNoTools': true,
    if (listedNonChat) 'listedNonChat': true,
    if (price != null) 'price': {'input': price!.input, 'output': price!.output},
    if (created != null) 'created': created,
    'tools': tools,
    if (embedding) 'embedding': true,
    if (image) 'image': true,
    if (imageEdits) 'imageEdits': true,
    if (speech) 'speech': true,
    if (named) 'named': true,
    if (preferred) 'preferred': true,
    if (gone) 'gone': true,
    if (vision != null) 'vision': vision,
    if (audio) 'audio': true,
    if (audioPrice != null) 'audioPrice': audioPrice,
  };

  /// The model of a `toJson()` object (a listing kept by a host); null when it is not one.
  static ModelInfo? fromJson(Object? json) {
    if (json is! Map) return null;
    final id = json['id'];
    final label = json['label'];
    if (id is! String || label is! String) return null;
    final p = json['price'];
    int? integer(Object? v) => v is num && v == v.roundToDouble() ? v.toInt() : null;
    return ModelInfo(
      id: id,
      label: label,
      tools: json['tools'] == true,
      contextWindow: integer(json['contextWindow']),
      windowAssumed: json['windowAssumed'] == true,
      listedNoTools: json['listedNoTools'] == true,
      listedNonChat: json['listedNonChat'] == true,
      price: p is Map && p['input'] is num && p['output'] is num
          ? (input: p['input'] as num, output: p['output'] as num)
          : null,
      created: integer(json['created']),
      embedding: json['embedding'] == true,
      image: json['image'] == true,
      imageEdits: json['imageEdits'] == true,
      speech: json['speech'] == true,
      named: json['named'] == true,
      preferred: json['preferred'] == true,
      gone: json['gone'] == true,
      vision: json['vision'] is bool ? json['vision'] as bool : null,
      audio: json['audio'] == true,
      audioPrice: json['audioPrice'] is num ? json['audioPrice'] as num : null,
    );
  }

  @override
  String toString() => 'ModelInfo($id)';
}

/// What is known of a provider's models, and when it was read (`Listing`).
class Listing {
  const Listing({
    required this.provider,
    required this.models,
    required this.fetchedAt,
    this.embeddingsUnread = false,
  });
  final String provider;
  final List<ModelInfo> models;

  /// When it was read, ms since the epoch.
  final int fetchedAt;

  /// OpenRouter's embedding models could not be read this time: which it has is NOT known.
  final bool embeddingsUnread;

  Map<String, Object?> toJson() => {
    'provider': provider,
    'models': [for (final m in models) m.toJson()],
    'fetchedAt': fetchedAt,
    if (embeddingsUnread) 'embeddingsUnread': true,
  };
}

/// Why talking to a provider failed, as a person is told it (`ProviderErrorCode`): one of
/// `unauthorized`, `forbidden`, `rate-limited`, `not-found`, `server`, `network`, `bad-response`,
/// `invalid-credential`, `disabled` (the host did not enable the provider or the listing), the
/// person's server's `local-url-invalid` / `-scheme` / `-insecure` / `-userinfo` / `-query`,
/// `local-url-outside`, `local-no-models`, `local-window`, `local-header`, and their gateway's
/// `cf-url-invalid`, `cf-access-pair`, `cf-model`, `cf-refused`, `cf-host`, `cf-cors`,
/// `cf-unreachable`, `no-models`.
///
/// Its message names the code and the status only: never a key, a header's value or a URL's
/// query (a [detail] carries plain values the sentence names - an address, a header's NAME).
class ProviderError implements Exception {
  ProviderError(this.code, {this.status, this.detail});
  final String code;
  final int? status;
  final Map<String, String>? detail;

  @override
  String toString() => status != null ? 'ProviderError: $code ($status)' : 'ProviderError: $code';
}

/// The error an HTTP status stands for (`errorOfStatus`).
ProviderError errorOfStatus(int status) => ProviderError(switch (status) {
  401 => 'unauthorized',
  403 => 'forbidden',
  429 => 'rate-limited',
  404 => 'not-found',
  _ => 'server',
}, status: status);
