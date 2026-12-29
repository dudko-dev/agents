// The providers' own model listings and the person's model per role - the app's `models/store.ts`
// and `settings.roleModels` / `autoAcross` / `chatModel` (the one model chosen in the chat's menu): only
// the listing and the choices are kept (`AppStorage.listings`: the settings port's `model_listings`
// namespace on a device, sembast's store of that name on the web), the picks are made again from them each time (the Dart core's
// `resolveRoles`), so a better table helps an old install too. A listing is read with the
// provider's own key, bound to its endpoint in the vault (`ProviderCredentialStore.keyFor`), and
// nothing else: no key is ever in the store, in a log or in a widget's state.

import 'dart:async';
import 'dart:developer' as developer;

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import '../servers/gateway.dart';
import '../servers/in_use.dart';
import '../servers/own_server.dart';
import '../servers/server_edit.dart';
import '../storage/records.dart' show Records;
import 'tuning.dart';

/// The app's cloud providers and the person's gateway (each with a listing; their servers have
/// one too).
const listedProviders = [
  'google',
  'anthropic',
  'openai',
  'openrouter',
  'deepseek',
  'qwen',
  'kimi',
  gatewayProvider,
];

/// The store's key that holds the choices (a provider's id never has an underscore first).
const _choicesKey = '_roles';

/// The store's key that holds the models' fine settings (`settings.modelTunings`).
const _tuningsKey = '_tunings';

/// A listing read through [keyOf]: the provider's key, bound to its own endpoint.
class _BoundKeys implements CredentialStore {
  _BoundKeys(this.keyOf);
  final Future<String?> Function(String ref) keyOf;
  @override
  Future<String?> getApiKey(String credentialRef) => keyOf(credentialRef);
}

class ModelListings extends ChangeNotifier {
  ModelListings(this.records, {this.client, this.picked});

  /// `AppStorage.listings`: the `model_listings` namespace of the settings port, or sembast's store.
  final Records records;

  /// The models the person picked by hand outside these choices (the settings': web search,
  /// speech, pictures, search by meaning).
  final Iterable<RoleModel> Function()? picked;

  /// The HTTP client of the listings (a test's; null: the platform's).
  final http.Client? client;

  final Map<String, Listing> _listings = {};
  Map<String, RoleModel> _choices = const {};
  bool? _across;
  RoleModel? _chatModel;
  Map<String, ModelTuning> _tunings = const {};
  final Set<String> _reading = {};
  final Map<String, ProviderError> _errors = {};
  Map<String, OwnServer> _servers = const {};
  GatewayConnection? _gateway;
  final Map<String, (Listing?, Listing)> _withTyped = {};

  /// The speech and speech-to-text models a call was refused since the app started
  /// ([refuseVoice]): not stored - such an answer can be wrong for a while, and a retired model
  /// leaves the provider's list itself.
  final Map<String, Set<String>> _refusedVoice = {};
  final Map<String, ({Listing all, ModelUse? use, String hand, Listing used})> _inUse = {};

  /// What changed since: a cache of what is made from the listings and the choices holds while
  /// this is the same.
  int revision = 0;

  @override
  void notifyListeners() {
    revision++;
    super.notifyListeners();
  }

  /// The person's servers as they are now: the model typed for one is part of its listing.
  void useServers(List<OwnServer> servers) {
    final next = {for (final s in servers) s.provider: s};
    if (next.length == _servers.length && next.entries.every((e) => _servers[e.key] == e.value)) {
      return;
    }
    _servers = next;
    _withTyped.clear();
    revision++;
  }

  /// The person's gateway as it is now: its choice of models is part of what is used of it.
  void useGateway(GatewayConnection? gateway) {
    if (identical(_gateway, gateway)) return;
    _gateway = gateway;
    _inUse.remove(gatewayProvider);
    revision++;
  }

  /// The models of [provider] the app may use: all a cloud provider lists; of a server's or the
  /// gateway's, those the person's choice allows (`usedModels` - the listing itself when that is
  /// all of them). Everything that offers or picks a model reads this.
  Listing? of(String provider) {
    final all = listed(provider);
    final server = _servers[provider];
    final gateway = isGatewayProvider(provider) ? _gateway : null;
    if (all == null || (server == null && gateway == null)) return all;
    final use = server?.models ?? gateway?.models;
    final hand = handOf(provider);
    final key = (hand.toList()..sort()).join('\n');
    // The same list while nothing changed: what is made of it is kept by the list.
    final made = _inUse[provider];
    if (made != null && identical(made.all, all) && identical(made.use, use) && made.hand == key) {
      return made.used;
    }
    final models = usedModels(all.models, use, hand);
    final used = identical(models, all.models)
        ? all
        : Listing(
            provider: provider,
            models: models,
            fetchedAt: all.fetchedAt,
            embeddingsUnread: all.embeddingsUnread,
          );
    _inUse[provider] = (all: all, use: use, hand: key, used: used);
    return used;
  }

  /// [of]'s models for speech and speech to text: without the ones a call was refused. Null
  /// while the list was not read.
  List<ModelInfo>? forVoice(String provider) {
    final models = of(provider)?.models;
    final refused = _refusedVoice[provider];
    if (models == null || refused == null) return models;
    return [
      for (final m in models)
        if (!refused.contains(m.id)) m,
    ];
  }

  /// A voice call was refused these models of [provider]: not picked again while the app runs.
  void refuseVoice(String provider, Set<String> ids) {
    (_refusedVoice[provider] ??= {}).addAll(ids);
    notifyListeners();
  }

  /// The person's own picks of [provider]'s models (`handPicked`): a role, the chat's one model,
  /// and the settings' ([picked]).
  Set<String> handOf(String provider) => {
    for (final c in [..._choices.values, ?_chatModel, ...?picked?.call()])
      if (c.provider == provider && c.id.isNotEmpty) c.id,
  };

  /// Everything [provider] lists, when a listing was read - or, for a server with a typed model,
  /// the list that model is on. What a server's choice is made from.
  Listing? listed(String provider) {
    final read = _listings[provider];
    final server = _servers[provider];
    if (server == null || server.model.isEmpty) return read;
    final made = _withTyped[provider];
    if (made != null && identical(made.$1, read)) return made.$2;
    final listing = withTypedModel(server, read);
    _withTyped[provider] = (read, listing);
    return listing;
  }

  /// Whether [provider]'s own list was read and kept.
  bool wasRead(String provider) => _listings.containsKey(provider);

  /// The person's model per role (`smart`, `medium`, `cheap`).
  Map<String, RoleModel> get choices => _choices;

  /// "Auto across providers" as the person set it (null: the default - on with two providers).
  bool? get across => _across;

  /// The one model chosen in the chat's menu for everything (`settings.chatModel`); null: Auto.
  RoleModel? get chatModel => _chatModel;

  /// Every model's fine settings, by `provider|id` (empty: every model on Auto).
  Map<String, ModelTuning> get tunings => _tunings;

  /// One model's fine settings (Auto: empty).
  ModelTuning tuningOf(String provider, String id) =>
      _tunings[tuningKey(provider, id)] ?? const ModelTuning();

  /// Change one model's fine settings: a null value is that field back to Auto (`onTune`).
  Future<void> tune(String provider, String id, Map<String, Object?> patch) async {
    _tunings = withTuning(_tunings, provider, id, patch);
    notifyListeners();
    await _saveTunings();
  }

  /// "Reset all to Auto" of one model.
  Future<void> resetTuning(String provider, String id) async {
    _tunings = {..._tunings}..remove(tuningKey(provider, id));
    notifyListeners();
    await _saveTunings();
  }

  Future<void> _saveTunings() =>
      records.put(_tuningsKey, {for (final e in _tunings.entries) e.key: e.value.toJson()});

  bool isReading(String provider) => _reading.contains(provider);
  ProviderError? errorOf(String provider) => _errors[provider];

  /// The listings of [connected], as the core's role helpers take them.
  List<ProviderListing> listingsOf(Iterable<String> connected) => [
    for (final p in connected)
      if (of(p) case final l?) (provider: p, models: l.models),
  ];

  Future<void> load() async {
    final all = await records.all();
    _listings.clear();
    // A record that is not there (nothing chosen) is read as that, not as what was before.
    _readChoices(const <String, Object?>{});
    _tunings = const {};
    for (final r in all) {
      if (r.key == _choicesKey) {
        _readChoices(r.value);
        continue;
      }
      if (r.key == _tuningsKey) {
        _tunings = parseTunings(r.value);
        continue;
      }
      final v = r.value;
      if (v is! Map || !(listedProviders.contains(r.key) || isServerProvider(r.key))) continue;
      final models = [for (final m in (v['models'] as List?) ?? const []) ?ModelInfo.fromJson(m)];
      final at = v['fetchedAt'];
      _listings[r.key] = Listing(
        provider: r.key,
        models: models,
        fetchedAt: at is int ? at : 0,
        embeddingsUnread: v['embeddingsUnread'] == true,
      );
    }
    notifyListeners();
  }

  void _readChoices(Object? v) {
    if (v is! Map) return;
    final roles = v['roles'];
    final out = <String, RoleModel>{};
    if (roles is Map) {
      for (final tier in tiers) {
        final c = roles[tier];
        if (c is Map && c['provider'] is String && c['id'] is String) {
          out[tier] = (provider: c['provider'] as String, id: c['id'] as String);
        }
      }
    }
    _choices = out;
    _across = v['across'] is bool ? v['across'] as bool : null;
    final chat = v['chat'];
    _chatModel = chat is Map && chat['provider'] is String && chat['id'] is String
        ? (provider: chat['provider'] as String, id: chat['id'] as String)
        : null;
  }

  Future<void> _saveChoices() => records.put(_choicesKey, {
    'roles': {
      for (final e in _choices.entries) e.key: {'provider': e.value.provider, 'id': e.value.id},
    },
    'across': ?_across,
    if (_chatModel case final c?) 'chat': {'provider': c.provider, 'id': c.id},
  });

  /// A role's model: [model] null = Automatic (the choice cleared).
  Future<void> choose(String tier, RoleModel? model) async {
    final next = {..._choices};
    if (model == null) {
      next.remove(tier);
    } else {
      next[tier] = model;
    }
    _choices = next;
    notifyListeners();
    await _saveChoices();
  }

  /// The chat's menu: one model for everything (`setChatModel` of the app).
  Future<void> setChatModel(RoleModel model) async {
    _chatModel = model;
    notifyListeners();
    await _saveChoices();
  }

  /// The chat's menu: Auto, or Auto across providers - no one model, the switch as chosen
  /// (`setAuto` of the app).
  Future<void> setAuto({required bool across}) async {
    _chatModel = null;
    _across = across;
    notifyListeners();
    await _saveChoices();
  }

  /// The chat on [provider] alone: its Auto, with the roles' choices on it kept and those on
  /// other providers dropped.
  Future<void> useOnly(String provider) async {
    _chatModel = null;
    _across = false;
    _choices = {
      for (final e in _choices.entries)
        if (e.value.provider == provider) e.key: e.value,
    };
    notifyListeners();
    await _saveChoices();
  }

  Future<void> setAcross(bool on) async {
    _across = on;
    notifyListeners();
    await _saveChoices();
  }

  /// Read [provider]'s listing with the key [keyOf] gives (the vault's, bound to its endpoint -
  /// or, before a key is stored, the one typed: the key check). Kept only when [keep]. Throws the
  /// listing's [ProviderError].
  Future<Listing> read(
    String provider, {
    required Future<String?> Function(String ref) keyOf,
    Map<String, String> regions = const {},
    bool keep = true,
  }) async {
    _reading.add(provider);
    _errors.remove(provider);
    notifyListeners();
    try {
      final listing = await listModels(
        provider,
        ListingConfig(
          enabled: {provider},
          credentials: _BoundKeys(keyOf),
          regions: regions,
          client: client,
        ),
      );
      if (keep) await put(listing);
      return listing;
    } on ProviderError catch (e) {
      if (keep) _errors[provider] = e;
      rethrow;
    } catch (cause) {
      developer.log('The models were not read: ${cause.runtimeType}', name: 'models');
      final e = ProviderError('network');
      if (keep) _errors[provider] = e;
      throw e;
    } finally {
      _reading.remove(provider);
      notifyListeners();
    }
  }

  /// [read] for one of the person's servers, with the [key] and [headers] given (the vault's, or
  /// the ones typed on its form), sent to its address only.
  Future<Listing> readServer(
    OwnServer server, {
    required String key,
    required Map<String, String> headers,
    bool keep = true,
  }) async {
    final provider = server.provider;
    _reading.add(provider);
    _errors.remove(provider);
    notifyListeners();
    try {
      final listing = await listServer((
        server: server,
        key: key,
        headers: headers,
      ), client: client);
      if (keep) await put(listing);
      return listing;
    } on ProviderError catch (e) {
      if (keep) _errors[provider] = e;
      rethrow;
    } catch (cause) {
      developer.log('The models were not read: ${cause.runtimeType}', name: 'models');
      final e = ProviderError('network');
      if (keep) _errors[provider] = e;
      throw e;
    } finally {
      _reading.remove(provider);
      notifyListeners();
    }
  }

  /// [read] for the person's gateway, with [secrets] (the vault's, or the ones typed).
  Future<Listing> readGateway(
    GatewayConnection gateway,
    GatewaySecrets secrets, {
    bool keep = true,
  }) async {
    _reading.add(gatewayProvider);
    _errors.remove(gatewayProvider);
    notifyListeners();
    try {
      final listing = await listGateway(gateway, secrets, client: client);
      if (keep) await put(listing);
      return listing;
    } on ProviderError catch (e) {
      if (keep) _errors[gatewayProvider] = e;
      rethrow;
    } catch (cause) {
      developer.log('The models were not read: ${cause.runtimeType}', name: 'models');
      final e = ProviderError('network');
      if (keep) _errors[gatewayProvider] = e;
      throw e;
    } finally {
      _reading.remove(gatewayProvider);
      notifyListeners();
    }
  }

  /// Keep a listing read elsewhere (the key form's check). A model a run found gone stays marked
  /// while it is listed.
  Future<void> put(Listing listing) async {
    final gone = {
      for (final m in _listings[listing.provider]?.models ?? const <ModelInfo>[])
        if (m.gone) m.id,
    };
    final kept = _marked(listing, gone);
    _listings[listing.provider] = kept;
    _errors.remove(listing.provider);
    notifyListeners();
    await records.put(listing.provider, kept.toJson());
  }

  /// A run found these listed models of [provider] gone or behind a licence: Auto picks past
  /// them from now on (`markGone`).
  Future<void> markGone(String provider, Set<String> ids) async {
    final listing = _listings[provider];
    if (listing == null || !listing.models.any((m) => ids.contains(m.id) && !m.gone)) return;
    final next = _marked(listing, ids);
    _listings[provider] = next;
    notifyListeners();
    await records.put(provider, next.toJson());
  }

  static Listing _marked(Listing listing, Set<String> gone) => gone.isEmpty
      ? listing
      : Listing(
          provider: listing.provider,
          models: [
            for (final m in listing.models) gone.contains(m.id) ? m.copyWith(gone: true) : m,
          ],
          fetchedAt: listing.fetchedAt,
          embeddingsUnread: listing.embeddingsUnread,
        );

  /// A provider's key was removed: its listing goes with it (its choices stay - Auto says so).
  Future<void> forget(String provider) async {
    _listings.remove(provider);
    _errors.remove(provider);
    _refusedVoice.remove(provider);
    notifyListeners();
    await records.delete(provider);
  }

  /// A server was deleted: its listing, its roles, its model in the chat's menu and its models'
  /// fine settings go with it.
  Future<void> drop(String provider) async {
    _choices = {
      for (final e in _choices.entries)
        if (e.value.provider != provider) e.key: e.value,
    };
    if (_chatModel?.provider == provider) _chatModel = null;
    _inUse.remove(provider);
    _withTyped.remove(provider);
    final tunings = {..._tunings}..removeWhere((key, _) => key.startsWith('$provider|'));
    final tuned = tunings.length != _tunings.length;
    _tunings = tunings;
    await forget(provider);
    await _saveChoices();
    if (tuned) await _saveTunings();
  }

  /// "Delete everything": the store was dropped; nothing stays in memory either.
  void clear() {
    _listings.clear();
    _errors.clear();
    _inUse.clear();
    _withTyped.clear();
    _choices = const {};
    _across = null;
    _chatModel = null;
    _tunings = const {};
    notifyListeners();
  }
}

/// [server]'s listing with the model the person typed on it (listed or not, it can be picked, and
/// it is a pick of theirs: `named`, always in use).
Listing withTypedModel(OwnServer server, Listing? read) {
  ModelInfo named(ModelInfo m) => ModelInfo.fromJson({...m.toJson(), 'named': true})!;
  final listed = read?.models ?? const <ModelInfo>[];
  final known = {for (final m in listed) m.id};
  return Listing(
    provider: server.provider,
    models: [
      if (!known.contains(server.model))
        for (final m in parseLocalModels({
          'data': [
            {'id': server.model},
          ],
        }, server.spec))
          if (!known.contains(m.id)) m.id == server.model ? named(m) : m,
      for (final m in listed) m.id == server.model ? named(m) : m,
    ],
    fetchedAt: read?.fetchedAt ?? 0,
  );
}

/// The key of [ref] the vault holds for that provider's own endpoint - the only way a listing
/// reads a key.
Future<String?> Function(String ref) boundKeyOf(
  ProviderCredentialStore keys, {
  required String providerType,
  String? baseURL,
}) =>
    (ref) => keys.keyFor(ref, providerType: providerType, baseURL: baseURL);
