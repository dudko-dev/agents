// The providers' own model listings and the person's model per role - the app's `models/store.ts`
// and `settings.roleModels` / `autoAcross` / `chatModel` (the one model chosen in the chat's menu): only
// the listing and the choices are kept (`AppStorage.listings`: the settings port's `model_listings`
// namespace on a device, sembast's store of that name on the web), the picks are made again from them each time (the Dart core's
// `resolveRoles`), so a better table helps an old install too. A listing is read with the
// provider's own key, bound to its endpoint in the vault (`ProviderCredentialStore.keyFor`), and
// nothing else: no key is ever in the store, in a log or in a widget's state.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import '../storage/records.dart' show Records;
import 'tuning.dart';

/// The demo's providers whose roles come from a listing (the app's cloud providers).
const listedProviders = ['google', 'anthropic', 'openai', 'openrouter', 'deepseek', 'qwen', 'kimi'];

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
  ModelListings(this.records, {this.client});

  /// `AppStorage.listings`: the `model_listings` namespace of the settings port, or sembast's store.
  final Records records;

  /// The HTTP client of the listings (a test's; null: the platform's).
  final http.Client? client;

  final Map<String, Listing> _listings = {};
  Map<String, RoleModel> _choices = const {};
  bool? _across;
  RoleModel? _chatModel;
  Map<String, ModelTuning> _tunings = const {};
  final Set<String> _reading = {};
  final Map<String, ProviderError> _errors = {};

  /// A provider's listing, when one was read.
  Listing? of(String provider) => _listings[provider];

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
      if (_listings[p] case final l?) (provider: p, models: l.models),
  ];

  Future<void> load() async {
    final all = await records.all();
    _listings.clear();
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
      if (v is! Map || !listedProviders.contains(r.key)) continue;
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
    } catch (_) {
      final e = ProviderError('network');
      if (keep) _errors[provider] = e;
      throw e;
    } finally {
      _reading.remove(provider);
      notifyListeners();
    }
  }

  /// Keep a listing read elsewhere (the key form's check).
  Future<void> put(Listing listing) async {
    _listings[listing.provider] = listing;
    _errors.remove(listing.provider);
    notifyListeners();
    await records.put(listing.provider, listing.toJson());
  }

  /// A provider's key was removed: its listing goes with it (its choices stay - Auto says so).
  Future<void> forget(String provider) async {
    _listings.remove(provider);
    _errors.remove(provider);
    notifyListeners();
    await records.delete(provider);
  }

  /// "Delete everything": the store was dropped; nothing stays in memory either.
  void clear() {
    _listings.clear();
    _errors.clear();
    _choices = const {};
    _across = null;
    _chatModel = null;
    _tunings = const {};
    notifyListeners();
  }
}

/// The key of [ref] the vault holds for that provider's own endpoint - the only way a listing
/// reads a key.
Future<String?> Function(String ref) boundKeyOf(
  ProviderCredentialStore keys, {
  required String providerType,
  String? baseURL,
}) =>
    (ref) => keys.keyFor(ref, providerType: providerType, baseURL: baseURL);
