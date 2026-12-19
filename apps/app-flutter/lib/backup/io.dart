// The demo's stores as a backup's source and a restore's target (the app's `backup/app-io.ts`).

// The app keeps its chats, memory, notebook and workspace in the sembast stores of
// dudko_agent_flutter (deprecated: the storage ports replace them, and the app moves to them in
// a later change).
// ignore_for_file: deprecated_member_use

import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:sembast/sembast.dart';

import '../memory/facts.dart';
import '../memory/store.dart';
import '../settings/demo_settings.dart';
import '../skills/import.dart';
import '../skills/store.dart';
import 'format.dart';
import 'keys.dart';
import 'write.dart';
import 'backup_section.dart';

/// When the last backup was made (ms), kept beside the settings.
Future<int?> readLastBackup(Database db) async {
  final v = await StoreRef<String, Object?>.main().record('lastBackup').get(db);
  return v is int ? v : null;
}

Future<void> writeLastBackup(Database db, int at) =>
    StoreRef<String, Object?>.main().record('lastBackup').put(db, at);

class DemoBackupIo implements BackupIo {
  DemoBackupIo({
    required this.db,
    required this.vault,
    required this.mcpServers,
    required this.factStore,
    required this.skillStore,
    required this.workspace,
  });
  final Database db;
  final SecretVault vault;
  final McpServers mcpServers;
  final FactsStore factStore;
  final UserSkillsStore skillStore;
  final VirtualFileSystem workspace;

  late final _chats = ChatStore(db);
  late final _memory = SembastContextStore(db);
  late final _lessons = SembastSkillStore(db);
  late final _settings = SettingsStore(db);
  late final _keys = ProviderCredentialStore(vault);

  // ── the source ──

  @override
  Future<List<ChatRecord>> chats() => _chats.list();

  /// Always there, as the app's: the defaults when nothing was saved yet.
  @override
  Future<Object?> settings() async => (await _settings.load()).toStored();

  @override
  Future<Map<String, Object?>?> models() async {
    final raw = await StoreRef<String, Object?>.main().record('model').get(db);
    return raw == null ? null : ModelChoice.fromStored(raw).toStored();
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
  Future<List<Skill>> lessons() => _lessons.list();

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
    return KeysPlain(providers: providers, mcpHeaders: headers);
  }

  // ── the target ──

  @override
  Future<ChatRecord?> chat(String id) => _chats.get(id);

  @override
  Future<void> putChat(ChatRecord record) =>
      stringMapStoreFactory.store('chats').record(record.id).put(db, record.toJson());

  @override
  Future<void> deleteChat(String id) => _chats.delete(id);

  @override
  Future<List<StoredMessage>> memory(String id) => _memory.load(id);

  @override
  Future<void> setMemory(String id, List<StoredMessage> messages) =>
      messages.isEmpty ? _memory.clear(id) : _memory.replace(id, messages);

  @override
  Future<void> writeSettings(Map<String, Object?> set) => _settings.save(DemoSettings(set));

  @override
  Future<void> writeModel(Map<String, Object?> stored) =>
      _settings.saveModel(ModelChoice.fromStored(stored));

  @override
  Future<Map<String, Object?>?> currentModel() => models();

  final _roles = StoreRef<String, Object?>('model_listings').record('_roles');

  @override
  Future<Map<String, Object?>?> roleChoices() async {
    final v = await _roles.get(db);
    return v is Map ? {for (final e in v.entries) '${e.key}': e.value} : null;
  }

  @override
  Future<void> writeRoleChoices(Map<String, Object?>? value) =>
      value == null ? _roles.delete(db) : _roles.put(db, value);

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
      mcpServers.add(spec, headers: headers);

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
  Future<List<String>> lessonNames() async => [for (final l in await _lessons.list()) l.name];

  @override
  Future<void> saveLesson(Skill lesson) => _lessons.save(lesson);

  @override
  Future<void> removeLesson(String name) async => _lessons.remove(name);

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
