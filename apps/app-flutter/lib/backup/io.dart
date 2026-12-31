// The demo's stores as a backup's source and a restore's target (the app's `backup/app-io.ts`).

import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';

import '../app/tuning.dart' show parseTunings;
import '../mcp_address.dart';
import '../memory/facts.dart';
import '../memory/store.dart';
import '../servers/plain_http.dart';
import '../settings/demo_settings.dart';
import '../settings/site_keys.dart';
import '../skills/import.dart';
import '../skills/store.dart';
import '../storage/app_storage.dart';
import '../storage/records.dart';
import 'format.dart';
import 'keys.dart';
import 'write.dart';
import 'backup_section.dart';

/// When the last backup was made (ms), kept beside the settings.
Future<int?> readLastBackup(Records settings) async {
  final v = await settings.get('lastBackup');
  return v is int ? v : null;
}

Future<void> writeLastBackup(Records settings, int at) => settings.put('lastBackup', at);

class DemoBackupIo implements BackupIo {
  DemoBackupIo({
    required this.storage,
    required this.vault,
    required this.mcpServers,
    required this.factStore,
    required this.skillStore,
    required this.workspace,
  });
  final AppStorage storage;
  final SecretVault vault;
  final McpServers mcpServers;
  final FactsStore factStore;
  final UserSkillsStore skillStore;
  final VirtualFileSystem workspace;

  late final _settings = SettingsStore(storage.settings);
  late final _keys = ProviderCredentialStore(vault, plainHttpServers: plainHttpServers);

  // ── the source ──

  @override
  Future<List<ChatRecord>> chats() => storage.allChats();

  /// Always there, as the app's: the defaults when nothing was saved yet.
  @override
  Future<Object?> settings() async => (await _settings.load()).toStored();

  @override
  Future<Map<String, Object?>?> models() async {
    final raw = await storage.settings.get('model');
    // Roles chosen while the chat's model was never changed: the choice as it is by default.
    if (raw == null && await roleChoices() == null) return null;
    return ModelChoice.fromStored(raw).toStored();
  }

  @override
  Future<List<Map<String, Object?>>> skills() async {
    await skillStore.load();
    return [
      for (final s in skillStore.skills)
        {
          'name': s.name,
          'description': s.description,
          'content': s.content,
          'files': [for (final f in s.files ?? const <SkillFile>[]) f.toJson()],
        },
    ];
  }

  Future<Map<String, String>> _headersOf(String url) async {
    final raw = await vault.getSecret(mcpHeadersKey(url));
    if (raw == null) return const {};
    try {
      final m = jsonDecode(raw);
      return {
        if (m is Map)
          for (final e in m.entries)
            if (e.key is String && e.value is String) e.key as String: e.value as String,
      };
    } on FormatException {
      return const {};
    }
  }

  @override
  Future<List<BackupServer>> mcp() async => [
    for (final s in mcpServers.servers)
      BackupServer(s.spec, [
        if (s.spec.auth == McpAuthKind.headers) ...(await _headersOf(s.spec.url)).keys,
      ]),
  ];

  @override
  Future<List<Fact>> facts() async {
    await factStore.load();
    return [...factStore.newest.reversed];
  }

  @override
  Future<List<Skill>> lessons() async => storage.notebook.list();

  @override
  Future<List<SourceFile>> files() async => [
    for (final f in await workspace.list()) SourceFile(f.path, f.size, f.mimeType, f.updatedAt),
  ];

  @override
  Future<({Uint8List bytes, bool text})?> readFile(String path) async {
    final f = await workspace.read(path);
    if (f == null) return null;
    return f.encoding == 'base64'
        ? (bytes: base64Decode(f.content), text: false)
        : (bytes: Uint8List.fromList(utf8.encode(f.content)), text: true);
  }

  @override
  Future<KeysPlain> keys() async {
    final providers = <String, Map<String, String>>{};
    for (final b in await _keys.bindings()) {
      final key = await _keys.keyFor(b.ref, providerType: b.providerType, baseURL: b.origin);
      if (key == null) continue;
      providers[b.ref] = {'provider': b.providerType, 'origin': b.origin, 'key': key};
    }
    final headers = <String, Map<String, String>>{};
    for (final s in mcpServers.servers) {
      if (s.spec.auth != McpAuthKind.headers) continue;
      final h = await _headersOf(s.spec.url);
      if (h.isNotEmpty) headers[s.spec.name] = h;
    }
    final siteHeaders = <String, Map<String, String>>{};
    for (final site in (await _settings.load()).siteKeys) {
      final values = await readSiteHeaders(vault, site);
      if (values != null) siteHeaders[site.host] = values;
    }
    return KeysPlain(providers: providers, mcpHeaders: headers, siteHeaders: siteHeaders);
  }

  // ── the target ──

  @override
  Future<ChatRecord?> chat(String id) => storage.chats.get(id);

  @override
  Future<void> putChat(ChatRecord record) => storage.putChat(record);

  @override
  Future<void> deleteChat(String id) => storage.chats.delete(id);

  @override
  Future<List<StoredMessage>> memory(String id) => storage.context.load(id);

  @override
  Future<void> setMemory(String id, List<StoredMessage> messages) =>
      messages.isEmpty ? storage.context.clear(id) : storage.context.replace(id, messages);

  @override
  Future<void> writeSettings(Map<String, Object?> set) => _settings.save(DemoSettings(set));

  @override
  Future<List<SiteKeyRecord>> siteKeys() async => (await _settings.load()).siteKeys;

  @override
  Future<bool> hasSiteValues(SiteKeyRecord record) async =>
      await readSiteHeaders(vault, record) != null;

  @override
  Future<void> saveSiteValues(String host, Map<String, String> values) =>
      setSiteHeaders(vault, host, values);

  @override
  Future<void> deleteSiteValues(String host) => deleteSiteHeaders(vault, host);

  @override
  Future<void> writeModel(Map<String, Object?> stored) =>
      _settings.saveModel(ModelChoice.fromStored(stored));

  @override
  Future<Map<String, Object?>?> currentModel() => models();

  static const _roles = '_roles';
  static const _tunings = '_tunings';

  @override
  Future<Map<String, Object?>?> roleChoices() async {
    final v = await storage.listings.get(_roles);
    return v is Map ? {for (final e in v.entries) '${e.key}': e.value} : null;
  }

  @override
  Future<void> writeRoleChoices(Map<String, Object?>? value) =>
      value == null ? storage.listings.delete(_roles) : storage.listings.put(_roles, value);

  @override
  Future<Map<String, Object?>> tunings() async => {
    for (final e in parseTunings(await storage.listings.get(_tunings)).entries)
      e.key: e.value.toJson(),
  };

  @override
  Future<void> writeTunings(Map<String, Object?> value) =>
      value.isEmpty ? storage.listings.delete(_tunings) : storage.listings.put(_tunings, value);

  @override
  Future<List<SkillDraft>> ownSkills() async {
    await skillStore.load();
    return [
      for (final s in skillStore.skills)
        SkillDraft(
          name: s.name,
          description: s.description,
          content: s.content,
          files: s.files ?? const [],
        ),
    ];
  }

  @override
  Future<String?> saveSkill(SkillDraft skill, {required bool replace}) async {
    final refused = await skillStore.save(skill, replace: replace);
    return refused == null ? null : '${refused.kind}';
  }

  @override
  Future<void> removeSkill(String name) => skillStore.remove(name);

  @override
  List<McpServerSpec> servers() => [for (final s in mcpServers.servers) s.spec];

  @override
  Future<void> addServer(McpServerSpec spec, Map<String, String>? headers) =>
      // A server as the person kept it: restored without the question of a new one.
      mcpServers is AppMcpServers
      ? (mcpServers as AppMcpServers).addAllowed(spec, headers: headers)
      : mcpServers.add(spec, headers: headers);

  @override
  Future<void> removeServer(String name) => mcpServers.remove(name);

  @override
  Future<({Fact? fact, FactProblem? problem})> putBackFact(Fact fact) async {
    final r = await factStore.putBack(id: fact.id, text: fact.text, at: fact.at, by: fact.by);
    return (fact: r.fact, problem: r.problem);
  }

  @override
  Future<void> removeFact(String id) async => factStore.remove(id);

  @override
  Future<List<String>> lessonNames() async => [
    for (final l in await storage.notebook.list()) l.name,
  ];

  @override
  Future<void> saveLesson(Skill lesson) async {
    await storage.notebook.save(lesson);
  }

  @override
  Future<void> removeLesson(String name) async {
    await storage.notebook.remove(name);
  }

  @override
  Future<void> writeFile(
    String path,
    Uint8List bytes, {
    required bool text,
    required String mimeType,
  }) async {
    await workspace.write(path, text ? utf8.decode(bytes) : bytes, mimeType: mimeType);
  }

  @override
  Future<void> deleteFile(String path) async => workspace.delete(path);

  @override
  Future<List<String>> filePaths() async => [for (final f in await workspace.list()) f.path];

  @override
  Future<List<String>> keyRefs() async => [for (final b in await _keys.bindings()) b.ref];

  @override
  Future<void> saveKey(BackupKey key) =>
      _keys.saveKey(ref: key.ref, providerType: key.provider, baseURL: key.origin, apiKey: key.key);

  @override
  Future<void> deleteKey(String ref) => _keys.deleteKey(ref);
}
