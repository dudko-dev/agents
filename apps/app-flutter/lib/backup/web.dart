// A backup made by the WEB app (`apps/app`, format `agent.dudko.dev/app-backup`, versions 1 to 4)
// read here: its manifest checked as the web app checks it (`backup/format.ts`' ManifestSchema
// and the version rules of `backup/read.ts`), then each part MAPPED to this app's shape and
// checked whole by THIS app's own rules (`format.dart`: the same functions as a backup of this
// app) before anything is written. A part that fails either is left out whole. What the web app
// has and this app has not (a provider, a feature) is left out and counted ([WebNotes]), and the
// restore's preview says it in words.
//
// Reading one is reading somebody else's bytes: nothing here trusts a field by its name - every
// value is checked for its kind first, and what comes out goes through the same checks as a
// backup of this app.

import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/voice_session.dart' show cleanAssistantName;

import '../app/listings.dart' show listedProviders;
import '../app/look.dart';
import '../app/tuning.dart' show parseRoleTuning, parseTunings, storedRoleTuning, tuningKey;
import '../decisions/decision_models.dart' show decisionModels;
import '../privacy/consent.dart' show Recipient;
import '../search/embed.dart' show embeddingProviderIds;
import '../servers/gateway.dart';
import '../servers/in_use.dart' show ModelUse;
import '../servers/own_server.dart';
import '../servers/server_secrets.dart' show serverSecretType;
import '../settings/demo_settings.dart';
import '../settings/site_keys.dart';
import '../settings/sites.dart' show chatSitesMax;
import '../skills/import.dart';
import '../speech/stt_catalog.dart' show deviceSpeechModels;
import '../tts/tts_catalog.dart' show deviceTtsModels;
import '../voice_chat/logic.dart' show voiceWayChain, voiceWayLive;
import 'format.dart';
import 'keys.dart';

/// The web app's format (`BACKUP_FORMAT`): its keys are bound to it too (`keys.ts`' AAD).
const webBackupFormat = 'agent.dudko.dev/app-backup';

/// The newest web version this app reads: 2 added `memory.json`, 3 `lessons.json`, 4 the headers
/// of the sites with keys (under the passphrase).
const webBackupVersion = 4;

/// The newest version of the web app's settings this app knows (`SETTINGS_VERSION`).
const webSettingsVersion = 5;

/// The web app's cap on MCP servers (`MCP_LIMITS.maxServers`).
const webMaxServers = 12;

/// The web app's cap on one server's tool permissions (`MCP_LIMITS.maxToolPermissions`).
const webMaxToolPermissions = 1024;

/// The web app's model of pictures on the device when its settings name none
/// (`DEVICE_IMAGE_MODEL`).
const _webDeviceImageModel = 'janus-pro-1b';

/// What of a web backup does not come back here, counted by kind, and what the mapping needs
/// later (the role choices, the servers' names, the MCP servers by their id).
class WebNotes {
  WebNotes(this.version);

  /// The web backup's version (1 to 4).
  final int version;

  /// Left out, by kind: `chatApps` (chats whose MCP App views are dropped), `skillBuiltin`
  /// (skills named as a built-in skill here), `deviceChat` (the chat ran on the web's "Chat on
  /// this device"), `servers` (your servers, which come back only with the keys: their addresses
  /// are kept with them), `roles` (role choices on the device or an unknown provider), `voices`
  /// (own / cloned voices), `siteKeys` (sites with keys this app cannot send for), `semantic`
  /// (search by meaning on a provider this app cannot use), `settings` (settings this app does not have: always 1 when there are
  /// settings), `keys` (keys of providers this app does not have: known once opened).
  final Map<String, int> leftOut = {};

  void note(String kind, [int n = 1]) {
    if (n > 0) leftOut[kind] = (leftOut[kind] ?? 0) + n;
  }

  /// The role choices (`model_listings`'s `_roles` record), or null: none in the backup.
  Map<String, Object?>? roles;

  /// The models' fine settings (`modelTuning`), by `provider|id` under this app's providers.
  Map<String, Object?> tunings = const {};

  /// The person's names of their servers, by id (the settings' list).
  final Map<String, String> serverTitles = {};

  /// Which of each server's models the app may use, by id (the settings' list), where chosen.
  final Map<String, ModelUse> serverModels = {};

  /// Which of the gateway's models the app may use (`modelUse`), where chosen.
  ModelUse? gatewayModels;

  /// The MCP servers' names here by the web record's id (the header values are filed by it).
  final Map<String, String> serverNames = {};
}

// ── small checks ──────────────────────────────────────────────────────────────────────────────

final _control = RegExp(r'[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]');
final _uuid = RegExp(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');
bool _label(Object? v, int max) => v is String && v.length <= max && !_control.hasMatch(v);
bool _count(Object? v) => v is int && v >= 0 && v <= ZipLimits.maxEntries;

bool _exactly(Map<Object?, Object?> m, Set<String> required, [Set<String> optional = const {}]) =>
    required.every(m.containsKey) &&
    m.keys.every((k) => k is String && (required.contains(k) || optional.contains(k)));

/// A provider of the web app that is one of the person's servers (`local:<id>`, or the one
/// `local` of an old backup).
bool _isServer(Object? p) => p == 'local' || (p is String && p.startsWith('local:'));

final _webServerId = RegExp(r'^[a-z0-9]{1,24}$');

/// A web provider id as this app has it: the same provider, one of the person's servers under its
/// id (the one `local` of an old backup is the first), or null: this app has no such provider.
String? _providerHere(Object? p) {
  if (p is! String) return null;
  if (listedProviders.contains(p)) return p;
  if (p == 'local') return serverProvider(migratedServerId);
  if (p.startsWith('local:') && _webServerId.hasMatch(p.substring(6))) return p;
  return null;
}

/// `{ provider, id }` of the web app (`RoleModel`), or null.
({String provider, String id})? _roleModel(Object? v) {
  if (v is! Map) return null;
  final provider = v['provider'];
  final id = v['id'];
  if (provider is! String || provider.length > 64) return null;
  if (id is! String || id.isEmpty || id.length > 200 || _control.hasMatch(id)) return null;
  return (provider: provider, id: id);
}

// ── the manifest ──────────────────────────────────────────────────────────────────────────────

const _webCounted = {'chats', 'models', 'skills', 'mcp', 'files'};

/// The web manifest, checked as the web app checks it (`ManifestSchema`: exactly its fields, each
/// of its kind; the notes from version 2 on, the lessons from version 3 on) - or null. The
/// counts come back in this app's [Manifest] (`settings`, `keys` as 0 / 1; absent notes or
/// lessons: 0).
({Manifest manifest, int version})? checkWebManifest(Object? value) {
  if (value is! Map ||
      !_exactly(value, const {'format', 'version', 'id', 'created', 'app', 'contents'})) {
    return null;
  }
  final version = value['version'];
  if (value['format'] != webBackupFormat || version is! int) return null;
  if (version < 1 || version > webBackupVersion) return null;
  final id = value['id'];
  final created = value['created'];
  if (id is! String || !_uuid.hasMatch(id)) return null;
  if (created is! String || created.length > 40 || DateTime.tryParse(created) == null) return null;
  final app = value['app'];
  if (app is! Map || !_exactly(app, const {'version', 'settings'})) return null;
  final appSettings = app['settings'];
  if (!_label(app['version'], 64) || appSettings is! int || appSettings < 0 || appSettings > 1000) {
    return null;
  }
  final contents = value['contents'];
  if (contents is! Map ||
      !_exactly(contents, {..._webCounted, 'settings', 'keys'}, const {'facts', 'lessons'})) {
    return null;
  }
  final out = <String, int>{};
  for (final k in _webCounted) {
    if (!_count(contents[k])) return null;
    out[k] = contents[k] as int;
  }
  for (final k in const ['facts', 'lessons']) {
    if (contents.containsKey(k) && !_count(contents[k])) return null;
    out[k] = (contents[k] as int?) ?? 0;
  }
  for (final k in const ['settings', 'keys']) {
    if (contents[k] is! bool) return null;
    out[k] = contents[k] == true ? 1 : 0;
  }
  // The version rules (`read.ts`): no lessons before 3 (no notes before 2: [webManifestFits]).
  if (version < 3 && contents.containsKey('lessons')) return null;
  return (manifest: Manifest(id: id, created: created, contents: out), version: version);
}

/// What the web manifest says is what the archive has (`read.ts`' rules: a part counted is
/// there; a version that has no notes or lessons has none of them).
bool webManifestFits(
  Manifest m,
  int version,
  List<String> names,
  List<int> chatNumbers,
  Set<int> fileNumbers,
) {
  bool has(String e) => names.contains(e);
  bool hasAll(int count, String Function(int) entry) =>
      [for (var i = 1; i <= count; i++) entry(i)].every(names.contains);
  return chatNumbers.length == m['chats'] &&
      hasAll(m['chats'], chatEntry) &&
      fileNumbers.length == m['files'] &&
      hasAll(m['files'], fileEntry) &&
      has(Entry.settings) == (m['settings'] == 1) &&
      has(Entry.keys) == (m['keys'] == 1) &&
      (m['files'] == 0 || has(Entry.files)) &&
      (m['models'] == 0 || has(Entry.models)) &&
      (m['skills'] == 0 || has(Entry.skills)) &&
      (m['mcp'] == 0 || has(Entry.mcp)) &&
      (m['facts'] == 0 || has(Entry.facts)) &&
      !(version < 2 && has(Entry.facts)) &&
      (m['lessons'] == 0 || has(Entry.lessons)) &&
      !(version < 3 && has(Entry.lessons));
}

// ── chats ─────────────────────────────────────────────────────────────────────────────────────

/// The fields of a message this app's chat draws (`ChatMessageView`); the rest - the web's MCP
/// App views (`apps`: they name the web app's servers), its media list and transcripts - are
/// left out.
const _messageFields = {
  'id', 'role', 'content', 'pending', 'startedAt', 'attachments', 'steps', 'approvals', //
  'subagents', 'notes', 'reasoning', 'usage', 'durationMs', 'skills', 'learned', 'writtenFiles',
  'error', 'fetches',
};

/// A web chat as this app's chat store holds it, or the value as it is when it is not a chat at
/// all (then [checkChats] refuses it). A chat that had MCP App views is counted.
Object? webChat(Object? value, WebNotes notes) {
  if (value is! Map) return value;
  final messages = value['messages'];
  if (messages is! List) return value;
  var apps = false;
  final out = <Object?>[];
  for (final m in messages) {
    if (m is! Map) {
      out.add(m);
      continue;
    }
    if (m['apps'] is List && (m['apps'] as List).isNotEmpty) apps = true;
    out.add({
      for (final e in m.entries)
        if (_messageFields.contains(e.key)) e.key: e.value,
    });
  }
  if (apps) notes.note('chatApps');
  return {
    for (final k in const ['id', 'title', 'createdAt', 'updatedAt', 'totalUsage'])
      if (value.containsKey(k)) k: value[k],
    'messages': out,
  };
}

// ── settings and models ───────────────────────────────────────────────────────────────────────

/// The kinds of the web's settings of a conversation by voice.
bool _voiceChatKinds(Map<Object?, Object?> s) {
  bool opt(String k, bool Function(Object?) ok) => !s.containsKey(k) || ok(s[k]);
  bool str(Object? v, int max) => v is String && v.length <= max;
  return const [
        'voiceChat',
        'voiceChatStrict',
        'voiceChatAutopilot',
        'voiceChatTasks',
        'voiceTurnsBargeIn',
      ].every((k) => opt(k, (v) => v is bool)) &&
      opt('voiceTurnsBargeInMode', (v) => str(v, 16)) &&
      opt('voiceChatTaskTokens', (v) => v is num) &&
      opt('voiceChatAutopilotSeenVersion', (v) => v is num) &&
      opt('voiceChatWay', (v) => str(v, 16)) &&
      opt('voiceChatName', (v) => str(v, 200)) &&
      opt('voiceChatSilenceMinutes', (v) => v is num) &&
      opt('voiceChatMaxMinutes', (v) => v is num) &&
      opt('voiceChatConsent', (v) => v is List && v.length <= 40 && v.every((p) => str(p, 64)));
}

/// A web field of the settings checked for its kind as the web's `SettingsSchema` declares it:
/// a field of another kind fails the whole part (as it fails the web app's own check).
bool _webSettingsKinds(Map<Object?, Object?> s) {
  bool opt(String k, bool Function(Object?) ok) => !s.containsKey(k) || ok(s[k]);
  bool str(Object? v, int max) => v is String && v.length <= max;
  bool strMap(Object? v, int keyMax, int valueMax) =>
      v is Map && v.entries.every((e) => str(e.key, keyMax) && str(e.value, valueMax));
  return opt('v', (v) => v is int && v >= 0 && v <= 1000) &&
      opt('operator', (v) => str(v, 64)) &&
      opt('language', (v) => str(v, 32)) &&
      opt('roles', (v) => strMap(v, 32, 64)) &&
      opt('approvalMode', (v) => str(v, 32)) &&
      opt('imageGeneration', (v) => v is bool) &&
      opt(
        'chatModel',
        (v) => v is Map && v.entries.every((e) => str(e.key, 64) && (str(e.value, 200))),
      ) &&
      opt(
        'roleModels',
        (v) =>
            v is Map &&
            v.entries.every(
              (e) =>
                  str(e.key, 16) &&
                  e.value is Map &&
                  str((e.value as Map)['provider'], 64) &&
                  str((e.value as Map)['id'], 200),
            ),
      ) &&
      opt('autoAcross', (v) => v is bool) &&
      _voiceChatKinds(s) &&
      opt('skillsOff', (v) => v is List && v.length <= 200 && v.every((n) => str(n, 64))) &&
      opt('selfSettingsOff', (v) => v is List && v.length <= 50 && v.every((n) => str(n, 64))) &&
      opt('pinnedModels', (v) => v is List) &&
      opt('recentModels', (v) => v is List) &&
      [
        'memory',
        'subagents',
        'runJs',
        'runSql',
        'selfSettings',
        'workspace',
        'egress',
        'askUser',
      ].every((k) => opt(k, (v) => v is bool)) &&
      opt('egressAllow', (v) => str(v, egressAllowMax)) &&
      opt(
        'siteKeys',
        (v) =>
            v is List &&
            v.length <= siteKeysMax &&
            v.every(
              (e) =>
                  e is Map &&
                  str(e['host'], 253) &&
                  e['headers'] is List &&
                  (e['headers'] as List).length <= siteHeadersMax &&
                  (e['headers'] as List).every((n) => str(n, 100)),
            ),
      ) &&
      opt(
        'egressFromChat',
        (v) => v is List && v.length <= chatSitesMax && v.every((h) => str(h, 253)),
      ) &&
      opt('thinking', (v) => str(v, 16));
}

/// The web app's `migrateSettings`, as far as this app needs it: the chat provider (version 0's
/// `operator`), the one chat model (per provider in versions 2 and 3, `{ provider, id }` from 4),
/// cloudflare gone (version 3), `local` as the first server (version 5).
Map<String, Object?> _migrated(Map<Object?, Object?> raw) {
  final s = <String, Object?>{for (final e in raw.entries) '${e.key}': e.value};
  var v = s['v'] is int ? s['v'] as int : 0;
  if (v == 0) {
    final operator = s.remove('operator');
    s['roles'] = operator is String ? {'chat': operator} : <String, Object?>{};
    v = 1;
  }
  if (v == 1) {
    s['chatModel'] = <String, Object?>{};
    v = 2;
  }
  if (v == 2) {
    final roles = s['roles'];
    if (roles is Map) {
      s['roles'] = {
        for (final e in roles.entries)
          if (e.value != 'cloudflare') e.key: e.value,
      };
    }
    final chatModel = s['chatModel'];
    if (chatModel is Map) s['chatModel'] = {...chatModel}..remove('cloudflare');
    v = 3;
  }
  if (v == 3) {
    final chatModel = s.remove('chatModel');
    final chat = (s['roles'] as Map?)?['chat'];
    final id = chatModel is Map && chat is String ? chatModel[chat] : null;
    if (id is String && id.isNotEmpty) s['chatModel'] = {'provider': chat, 'id': id};
    v = 4;
  }
  if (v == 4) {
    Object? moved(Object? p) => p == 'local' ? 'local:main' : p;
    Object? choice(Object? c) => c is Map ? {...c, 'provider': moved(c['provider'])} : c;
    final roles = s['roles'];
    if (roles is Map) s['roles'] = {for (final e in roles.entries) e.key: moved(e.value)};
    final roleModels = s['roleModels'];
    if (roleModels is Map) {
      s['roleModels'] = {for (final e in roleModels.entries) e.key: choice(e.value)};
    }
    for (final k in const ['chatModel', 'searchModel', 'transcriptionModel', 'speechModel']) {
      if (s.containsKey(k)) s[k] = choice(s[k]);
    }
    v = 5;
  }
  s['v'] = v;
  return s;
}

/// A conversation by voice, past its switches: the same way ids and bounds in both apps.
void _voiceChat(Map<Object?, Object?> s, Map<String, Object?> out) {
  if (s['voiceChatWay'] case final String way when way == voiceWayLive || way == voiceWayChain) {
    out['voiceChatWay'] = way;
  }
  if (s['voiceChatName'] case final String name) {
    out['voiceChatName'] = cleanAssistantName(name) ?? '';
  }
  if (s['voiceChatSilenceMinutes'] case final num minutes when minutes.isFinite) {
    out['voiceChatSilenceMinutes'] = minutes.round().clamp(1, 60);
  }
  if (s['voiceChatMaxMinutes'] case final num minutes when minutes.isFinite) {
    out['voiceChatMaxMinutes'] = minutes.round().clamp(1, 120);
  }
  // A whole number only, as the web app reads it: anything else says no warning was seen.
  if (s['voiceChatAutopilotSeenVersion'] case final num seen
      when seen.isFinite && seen == seen.roundToDouble()) {
    out['voiceChatAutopilotSeenVersion'] = seen.toInt().clamp(0, 1000);
  }
  // As the web app reads it: none, or a whole number within its bounds; else the standard one
  // (left out here: this app's own).
  if (s['voiceChatTaskTokens'] case final num tokens
      when tokens == 0 ||
          (tokens.isFinite &&
              tokens == tokens.roundToDouble() &&
              tokens >= 10000 &&
              tokens <= 100000000)) {
    out['voiceChatTaskTokens'] = tokens.toInt();
  }
  if (s['voiceChatConsent'] case final List<Object?> agreed) {
    // A cloud provider's permission for its sound means the same here. A server's is kept under
    // its address here, which the web's id does not say: it is asked again.
    out['voiceChatConsent'] = [
      for (final id in agreed)
        if (id is String && listedProviders.contains(id)) Recipient.provider(id, id).key,
    ].take(16).toList();
  }
}

/// The web's settings (any version), the web's model records (`models.json`, read loosely: the
/// image model per provider, the roles of a backup before version 4) and the names of the skills
/// that come back - mapped to this app's settings record (`{v, set}`), then [checkSettings].
/// Sets [WebNotes.roles] and [WebNotes.serverTitles] too.
Part<Map<String, Object?>> webSettings(
  Object? raw,
  Object? models,
  List<String> skillNames,
  WebNotes notes,
) {
  if (raw is! Map || !_webSettingsKinds(raw)) return const Part.fail();
  final version = raw['v'] is int ? raw['v'] as int : 0;
  if (version > webSettingsVersion) return const Part.fail();
  final s = _migrated(raw);
  final roles = s['roles'] is Map ? s['roles'] as Map : const {};
  String? role(String capability) =>
      roles[capability] is String ? roles[capability] as String : null;
  bool? flag(String k) => s[k] is bool ? s[k] as bool : null;
  String? text(String k) => s[k] is String ? s[k] as String : null;
  final out = <String, Object?>{};

  // The servers: their names are in the settings, their addresses with their keys.
  if (s['servers'] case final List<Object?> list) {
    for (final e in list) {
      if (e is Map && e['id'] is String && e['name'] is String) {
        notes.serverTitles[e['id'] as String] = cleanServerName(e['name'] as String);
        if (ModelUse.parse(e['models']) case final use?) {
          notes.serverModels[e['id'] as String] = use;
        }
      }
    }
    notes.note('servers', notes.serverTitles.length);
  }
  // The gateway's choice of its models (its address is with its keys).
  if (s['modelUse'] case final Map<Object?, Object?> use) {
    notes.gatewayModels = ModelUse.parse(use[gatewayProvider]);
  }
  final chat = role('chat');
  if (chat == 'webllm') notes.note('deviceChat');

  if (text('approvalMode') case final v?) out['approvalMode'] = v;
  // The chat's thinking: the web's absent / `auto` is the provider's default (`off` here); the
  // web's `off` is no thinking (`none` here).
  final thinking = text('thinking');
  out['thinking'] = switch (thinking) {
    null || 'auto' => 'off',
    'off' => 'none',
    final t => t,
  };
  final language = text('language');
  if (language != null && language != 'auto') out['lang'] = language;
  for (final k in const [
    'imageGeneration', 'webSearch', 'dictation', 'readAloud', 'localSearch', //
    'runJs', 'runSql', 'workspace', 'egress', 'selfSettings', 'askUser', //
    'voiceChat', 'voiceChatStrict', 'voiceChatAutopilot', 'voiceChatTasks', //
  ]) {
    if (flag(k) case final v?) out[k] = v;
  }
  if (voiceTurnsBargeInOf(s['voiceTurnsBargeInMode'], s['voiceTurnsBargeIn']) case final v?) {
    out['voiceTurnsBargeInMode'] = v;
    out['voiceTurnsBargeIn'] = v == 'confirmed';
  }
  _voiceChat(s, out);
  if (text('egressAllow') case final v?) out['egressAllow'] = v;
  if (s['egressFromChat'] case final List<Object?> v) out['egressFromChat'] = v;
  // The picker's pinned and recent models: the same `{ provider, id }`.
  for (final (key, max) in const [('pinnedModels', pinnedMax), ('recentModels', recentMax)]) {
    if (s[key] case final List<Object?> list) out[key] = storedModels(parseModelList(list, max));
  }
  // The sites with keys, names and choices: the same record; those this app can send for.
  if (s['siteKeys'] case final List<Object?> listed) {
    final sites = parseSiteKeys(listed)!;
    if (sites.isNotEmpty) out['siteKeys'] = [for (final k in sites) k.toJson()];
    if (sites.length < listed.length) notes.note('siteKeys', listed.length - sites.length);
  }
  if (flag('subagents') case final v?) out['helpers'] = v;
  if (flag('memory') case final v?) out['learning'] = v;
  if (text('pictures') case final v?) out['pictures'] = v;
  if (s['selfSettingsOff'] case final List<Object?> v) out['selfSettingsOff'] = v;

  // A capability's provider and model: the web's role and its `{ provider, id }`.
  void capability(String roleName, String modelKey, String providerOut, String modelOut) {
    final p = role(roleName);
    if (p == null) return;
    out[providerOut] = p;
    final m = _roleModel(s[modelKey]);
    if (m != null && m.provider == p) out[modelOut] = m.id;
  }

  capability('search', 'searchModel', 'searchProvider', 'searchModel');
  capability('transcription', 'transcriptionModel', 'sttProvider', 'sttModel');
  capability('speech', 'speechModel', 'ttsProvider', 'ttsModel');
  if (text('speechVoice') case final v?) out['ttsVoice'] = v;
  final image = role('image');
  if (image != null) {
    out['imageProvider'] = image;
    if (models is List) {
      for (final m in models) {
        if (m is Map && m['provider'] == image && m['imageModel'] is String) {
          out['imageModel'] = m['imageModel'];
        }
      }
    }
  }
  if (text('dictationEngine') case final v?) {
    out['dictationEngine'] = v == 'browser' ? 'platform' : v;
  }
  if (text('sttEngine') case final v?) out['sttEngine'] = v;
  // A model on the device this app does not run stays as it is here (the note on the settings).
  if (text('deviceSttModel') case final v? when deviceSpeechModels.any((m) => m.id == v)) {
    out['deviceSttModel'] = v;
  }
  if (text('deviceImageModel') case final v?) out['deviceImageModel'] = v;
  // Pictures from the model on the device: here the choice is the provider's.
  if (s['imageEngine'] == 'device') {
    out['imageProvider'] = 'device';
    out['deviceImageModel'] ??= _webDeviceImageModel;
    out.remove('imageModel');
  }
  final readsWith = text('readModel');
  final knownReader = deviceTtsModels.any((m) => m.id == readsWith);
  if (text('readAloudEngine') case final v?) {
    if (v == 'clone') {
      out['readAloudEngine'] = 'device';
      notes.note('voices');
    } else {
      // Read with a model of its own this app does not have: the device's voices.
      out['readAloudEngine'] = v == 'model' && readsWith != null && !knownReader ? 'device' : v;
    }
  }
  if (s['ownVoices'] is List && (s['ownVoices'] as List).isNotEmpty ||
      s['deviceVoices'] is List && (s['deviceVoices'] as List).isNotEmpty) {
    if (notes.leftOut['voices'] == null) notes.note('voices');
  }
  if (knownReader) {
    out['readModel'] = readsWith;
    if (text('readModelVoice') case final v?) out['readModelVoice'] = v;
  }

  // Search by meaning: its provider and model where this app embeds with it, on or off.
  final embedder = s['semanticEngine'] == 'device'
      ? 'device'
      : _roleModel(s['embeddingModel'])?.provider ?? role('embeddings');
  final embeds =
      embedder != null && (embedder == 'device' || embeddingProviderIds.contains(embedder));
  if (embeds) {
    out['semanticProvider'] = embedder;
    final m = _roleModel(s['embeddingModel']);
    if (m != null && m.provider == embedder) out['semanticModel'] = m.id;
  }
  if (flag('semanticSearch') case final on?) {
    out['semanticSearch'] = on && embeds;
    if (on && !embeds) notes.note('semantic');
  }
  // The fine settings of a run (`agentPrefs`), within this app's bounds; 0 is "no cap" for the
  // tool calls and the tokens there, and none for the revisions and the helpers.
  if (s['agentPrefs'] case final Map<Object?, Object?> prefs) {
    void limit(String k, int min, int max, {String? here, bool none = false}) {
      if (prefs[k] case final int n when n > 0 || (none && n == 0)) {
        out[here ?? k] = n.clamp(min, max);
      }
    }

    limit('maxIterations', 1, 50);
    limit('maxToolCalls', 1, 10000);
    limit('maxTotalTokens', 1, 100000000);
    limit('threshold', 50, 95, here: 'compactionThreshold');
    limit('maxPlanSteps', 1, 30);
    limit('maxRevisions', 0, 10, none: true);
    limit('helpersPerRun', 0, 10, none: true);
    limit('stepTimeoutSec', 30, 1800);
    if (_roleModel(prefs['summariser']) case final model?
        when _providerHere(model.provider) != null) {
      out['summariser'] = storedModels([
        (provider: _providerHere(model.provider)!, id: model.id),
      ]).first;
    }
    if (prefs['compaction'] == false) out['autoCompact'] = false;
  }
  // Decisions: off in both apps until chosen. A provider's decision model, a model of one of the
  // person's servers, or the classifier on the device.
  final decision = s['decisionRole'] is Map ? s['decisionRole'] as Map : null;
  final asked = decision?['engine'] == 'provider' ? _roleModel(decision!['model']) : null;
  final by = decision?['engine'] == 'device' ? 'device' : _providerHere(asked?.provider);
  // A cloud provider only with its decision model; a server with the model it was asked of.
  final known =
      by != null && (by == 'device' || isServerProvider(by) || decisionModels[by] == asked?.id);
  out['decision'] = known;
  if (known) {
    out['decisionBy'] = by;
    out['decisionModel'] = isServerProvider(by) ? asked!.id : '';
  }
  // The roles' thinking levels: the same name and shape.
  final levels = parseRoleTuning(s['roleTuning']);
  if (levels.isNotEmpty) out['roleTuning'] = storedRoleTuning(levels);
  // The models' fine settings, under the providers as they are here.
  notes.tunings = {
    for (final e in parseTunings(s['modelTuning']).entries)
      if (e.key.indexOf('|') case final at when at > 0)
        if (_providerHere(e.key.substring(0, at)) case final provider?)
          tuningKey(provider, e.key.substring(at + 1)): e.value.toJson(),
  };
  // The look: one of the web's four is one of this app's four.
  final look = Appearance.values.where((a) => a.name == (text('appearance') ?? 'standard'));
  if (look.isNotEmpty) out.addAll(look.first.patch);
  // The skills: the built-in ones here, and the person's own that come back unless switched off.
  final off = [if (s['skillsOff'] case final List<Object?> list) ...list.whereType<String>()];
  out['enabledSkills'] = [
    for (final b in defaultSettings['enabledSkills']! as List<Object?>) b,
    for (final n in skillNames)
      if (!off.contains(n)) n,
  ];
  notes.note('settings');

  // The role choices (`_roles`): only models of a provider this app lists.
  final chatModel = _roleModel(s['chatModel']);
  final roleModels = <String, Object?>{};
  var elsewhere = 0;
  final rawRoles = s['roleModels'];
  if (rawRoles is Map) {
    for (final tier in const ['smart', 'medium', 'cheap']) {
      final m = _roleModel(rawRoles[tier]);
      if (m == null) continue;
      if (_providerHere(m.provider) case final provider?) {
        roleModels[tier] = {'provider': provider, 'id': m.id};
      } else {
        elsewhere++;
      }
    }
  } else if (chat != null && _providerHere(chat) != null && models is List) {
    // Before version 4: the chat provider's own choices, in its record of `models.json`.
    for (final m in models) {
      if (m is Map && m['provider'] == chat && m['overrides'] is Map) {
        final o = m['overrides'] as Map;
        for (final tier in const ['smart', 'medium', 'cheap']) {
          final id = o[tier];
          if (id is String && id.isNotEmpty && id.length <= 200) {
            roleModels[tier] = {'provider': _providerHere(chat)!, 'id': id};
          }
        }
      }
    }
  }
  final chatProvider = chatModel == null ? null : _providerHere(chatModel.provider);
  if (chatModel != null && chatProvider == null) elsewhere++;
  notes.note('roles', elsewhere);
  notes.roles = {
    'roles': roleModels,
    'across': ?flag('autoAcross'),
    if (chatProvider != null) 'chat': {'provider': chatProvider, 'id': chatModel!.id},
  };

  return checkSettings({'v': settingsVersion, 'set': out});
}

/// The model choice of a web backup (`ModelChoice`, as stored): the chat's provider. The
/// servers and a region are in the keys (the web keeps them with the key).
Part<List<Map<String, Object?>>> webModelChoice(Object? settings) {
  if (settings is! Map) return const Part.ok([]);
  final s = _migrated(settings);
  final roles = s['roles'];
  final option = _providerHere(roles is Map ? roles['chat'] : null);
  if (option == null) return const Part.ok([]);
  return checkModels([ModelChoice(id: option).toStored()]);
}

// ── skills, MCP servers, lessons ──────────────────────────────────────────────────────────────

/// The web's skills (the same shape as this app's): the description as one line, and a skill
/// named as one of this app's built-in skills left out (counted); then [checkSkills].
Part<List<SkillDraft>> webSkills(Object? value, Iterable<String> builtin, WebNotes notes) {
  if (value is! List) return const Part.fail();
  final builtins = builtin.toSet();
  final out = <Object?>[];
  for (final v in value) {
    if (v is Map && builtins.contains(v['name'])) {
      notes.note('skillBuiltin');
      continue;
    }
    if (v is Map && v['description'] is String) {
      out.add({
        ...v,
        'description': (v['description'] as String).replaceAll(RegExp(r'\s+'), ' ').trim(),
      });
    } else {
      out.add(v);
    }
  }
  return checkSkills(out, builtin);
}

/// The web's MCP servers (`McpSchema`: exactly its fields) as this app's records: the same name,
/// address, sign-in, switch and apps; its skills as the protocol they need here (`auto`); a rule
/// per tool under the key this app mounts it by ([mcpToolKey]). Then [checkMcp].
Part<List<BackupServer>> webMcp(Object? value, WebNotes notes) {
  if (value is! List || value.length > webMaxServers) return const Part.fail();
  final out = <Object?>[];
  final ids = <String>{};
  for (final v in value) {
    if (v is! Map ||
        !_exactly(
          v,
          const {'id', 'name', 'url', 'auth', 'headerNames', 'enabled'},
          const {'skills', 'apps', 'toolPermissions'},
        )) {
      return const Part.fail();
    }
    final id = v['id'];
    final name = v['name'];
    final perms = v['toolPermissions'] ?? const <String, Object?>{};
    if (id is! String || !ids.add(id) || name is! String) return const Part.fail();
    if (v['url'] is! String || v['enabled'] is! bool) return const Part.fail();
    if (!const ['none', 'headers', 'oauth'].contains(v['auth'])) return const Part.fail();
    for (final k in const ['skills', 'apps']) {
      if (v.containsKey(k) && v[k] is! bool) return const Part.fail();
    }
    if (perms is! Map || perms.length > webMaxToolPermissions) return const Part.fail();
    // The web files a rule under the server's own name for a tool, this app under the key the
    // tool is mounted under (`read.all` -> `<server>__read_all`): names that meet in one key
    // share its rule, the strictest of theirs.
    final claims = <String, List<String>>{};
    for (final e in perms.entries) {
      final tool = e.key;
      final rule = e.value;
      if (tool is! String || tool.isEmpty || tool.length > 128) return const Part.fail();
      if (rule is! String || !const ['allow', 'ask', 'deny'].contains(rule)) {
        return const Part.fail();
      }
      (claims[mcpToolKey(name, tool)] ??= []).add(rule);
    }
    // Which of them a server lists first, and so which is mounted as `…_2`, a backup does not say:
    // each of those keys is claimed by all of them.
    // As the names alone claim them: what is added below claims nothing further.
    final named = {
      for (final e in claims.entries) e.key: [...e.value],
    };
    for (final MapEntry(:key, :value) in named.entries) {
      for (var n = 2; n <= value.length; n++) {
        (claims[mcpToolKey(name, key.substring(name.length + 2), nth: n)] ??= []).addAll(value);
      }
    }
    final rules = {
      for (final MapEntry(:key, :value) in claims.entries)
        key: const ['deny', 'ask', 'allow'].firstWhere(value.contains),
    };
    notes.serverNames[id] = name;
    out.add({
      'name': name,
      'url': v['url'],
      'protocol': v['skills'] == true ? 'auto' : 'legacy',
      'auth': v['auth'],
      'enabled': v['enabled'],
      'toolPermissions': rules,
      if (v['skills'] == true) 'skills': true,
      if (v['apps'] == true) 'apps': true,
      'headerNames': v['headerNames'],
    });
  }
  return checkMcp(out);
}

/// Canonical JSON (keys sorted): two values that differ only in the order of their keys are
/// the same.
String _canonical(Object? v) {
  Object? sorted(Object? x) => x is Map
      ? {for (final k in (x.keys.map((k) => '$k').toList()..sort())) k: sorted(x[k])}
      : x is List
      ? [for (final e in x) sorted(e)]
      : x;
  return jsonEncode(sorted(v));
}

/// The web's lessons (the same shape): the origin in the order this app writes it - only when
/// it is the very same origin; then [checkLessons].
Part<List<Skill>> webLessons(Object? value) {
  if (value is! List) return const Part.fail();
  final out = <Object?>[];
  for (final v in value) {
    if (v is Map && v['origin'] is Map) {
      final origin = lessonOrigin(v['origin']);
      if (origin == null || _canonical(origin.toJson()) != _canonical(v['origin'])) {
        return const Part.fail();
      }
      out.add({...v, 'origin': origin.toJson()});
    } else {
      out.add(v);
    }
  }
  return checkLessons(out);
}

// ── keys ──────────────────────────────────────────────────────────────────────────────────────

/// The fields of a web credential (`ProviderDef.fields`): a cloud provider's, and a server's.
const _cloudFields = {'apiKey'};
const _gatewayFields = {
  'baseUrl', 'apiKey', 'accessClientId', 'accessClientSecret', 'imageModel', //
};
const _regionFields = {'apiKey', 'region'};
const _serverFields = {
  'baseUrl', 'apiKey', 'tools', 'images', 'imageModel', 'imageEdits', 'headers', 'speechModel', //
  'window', 'voiceUrl',
};

/// What the passphrase opened in a web backup, checked by the web's rules (exactly a provider's
/// fields, each a trimmed one-line value, a region one of the provider's) and mapped to this
/// app's vault: each cloud key bound to its provider's address here (Qwen and Kimi to their
/// region's), each of the person's servers into the model choice with its key and extra headers
/// bound to its address, MCP header values by server name. A provider this app does not have is
/// left out and counted (`leftOut`). Anything that does not fit: `damaged`, and nothing of the
/// keys is restored.
({
  List<BackupKey> keys,
  Map<String, Map<String, String>> headers,
  Map<String, Object?> model,
  int leftOut,
})
checkWebKeys(KeysPlain plain, List<BackupServer> servers, WebNotes notes) {
  final damaged = BackupError('damaged', 'the keys do not fit this backup');
  final keys = <BackupKey>[];
  final regions = <String, String>{};
  final ownServers = <OwnServer>[];
  GatewayConnection? gateway;
  var leftOut = 0;
  // `headers` is a server's whole set as one JSON text: longer than one value may be.
  bool value(String field, String v) =>
      v.isNotEmpty &&
      v.trim() == v &&
      (field == 'headers'
          ? v.length <= 70000 && !RegExp(r'[\r\n\u0000]').hasMatch(v)
          : v.length <= 4096 && headerValueOk(v));
  for (final e in plain.providers.entries) {
    final id = e.key;
    final f = e.value;
    if (!f.entries.every((x) => value(x.key, x.value))) throw damaged;
    if (id == 'webllm') {
      if (f.isNotEmpty) throw damaged;
      continue;
    }
    if (_isServer(id)) {
      if (!f.keys.every(_serverFields.contains) || f['baseUrl'] == null) throw damaged;
      final sid = id == 'local' ? migratedServerId : id.substring(6);
      final url = f['baseUrl']!;
      final origin = credentialOriginOf(serverSecretType, url);
      if (origin == null || !_webServerId.hasMatch(sid)) throw damaged;
      final Map<String, String> extra;
      try {
        extra = parseServerHeaders(f['headers']);
      } on ProviderError {
        throw damaged;
      }
      final title = notes.serverTitles[sid] ?? '';
      final server = OwnServer.fromStored({
        'id': sid,
        'name': title.isEmpty ? addressName(url) : title,
        'baseUrl': url,
        for (final k in const [
          'tools', 'images', 'window', 'imageModel', 'imageEdits', 'speechModel', //
        ])
          k: ?f[k],
        'models': ?notes.serverModels[sid]?.toJson(),
      });
      if (server == null || ownServers.any((s) => s.id == sid)) {
        leftOut++;
        continue;
      }
      ownServers.add(server);
      if (f['apiKey'] case final key?) {
        keys.add(BackupKey(server.keyRef, serverSecretType, origin, key));
      }
      if (extra.isNotEmpty) {
        keys.add(BackupKey(server.headersRef, serverSecretType, origin, jsonEncode(extra)));
      }
      continue;
    }
    if (id == gatewayProvider) {
      // The person's gateway: its address, and its secrets bound to it.
      final address = f['baseUrl'];
      if (!f.keys.every(_gatewayFields.contains) || address == null) throw damaged;
      final connection = GatewayConnection.fromStored({
        'baseUrl': address,
        'imageModel': f['imageModel'],
        'models': notes.gatewayModels?.toJson(),
      });
      final origin = connection == null
          ? null
          : credentialOriginOf(gatewaySecretType, connection.url);
      if (connection == null || origin == null) throw damaged;
      final accessId = f['accessClientId'];
      final accessSecret = f['accessClientSecret'];
      if ((accessId == null) != (accessSecret == null)) throw damaged;
      gateway = connection;
      if (cleanGatewayToken(f['apiKey']) case final token when token.isNotEmpty) {
        keys.add(BackupKey(gatewayTokenRef, gatewaySecretType, origin, token));
      }
      if (accessId != null && accessSecret != null) {
        keys.add(
          BackupKey(
            gatewayAccessRef,
            gatewaySecretType,
            origin,
            accessTokenJson(accessId, accessSecret),
          ),
        );
      }
      continue;
    }
    if (!listedProviders.contains(id)) {
      // A provider the web app has and this app has not (or no longer: cloudflare).
      if (!RegExp(r'^[a-z0-9-]{1,32}$').hasMatch(id)) throw damaged;
      leftOut++;
      continue;
    }
    final region = regionProviders.contains(id);
    final fields = region ? _regionFields : _cloudFields;
    final key = f['apiKey'];
    if (key == null || !f.keys.every(fields.contains)) throw damaged;
    final String type;
    final String? baseURL;
    if (region) {
      final r = f['region'];
      if (r != null && !regionValid(id, r)) throw damaged;
      if (r != null) regions[id] = r;
      type = id;
      baseURL = regionBaseUrl(id, r);
    } else if (id == 'openrouter') {
      type = 'openai-compatible';
      baseURL = 'https://openrouter.ai/api/v1';
    } else {
      type = id;
      baseURL = null;
    }
    final origin = credentialOriginOf(type, baseURL);
    if (origin == null) throw damaged;
    keys.add(BackupKey(id, type, origin, key));
  }
  final headers = <String, Map<String, String>>{};
  for (final e in plain.mcpHeaders.entries) {
    final name = notes.serverNames[e.key];
    if (name == null) throw damaged;
    headers[name] = e.value;
  }
  // The header values by this app's rules (each server of the list, exactly its names).
  final checked = checkKeys(const {}, headers, servers);
  return (
    keys: [
      for (final k in keys) ...checkKeys({k.ref: _keyFields(k)}, const {}, const []).keys,
    ],
    headers: checked.headers,
    model: {
      if (regions.isNotEmpty) 'regions': regions,
      if (ownServers.isNotEmpty) 'servers': [for (final s in ownServers) s.toStored()],
      'gateway': ?gateway?.toStored(),
    },
    leftOut: leftOut,
  );
}

Map<String, String> _keyFields(BackupKey k) => {
  'provider': k.provider,
  'origin': k.origin,
  'key': k.key,
};

/// The format a backup's keys are bound to (`keys.dart`' AAD).
String keysFormatFor(bool web) => web ? webBackupFormat : backupFormat;
