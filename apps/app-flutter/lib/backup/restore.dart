// Writing a checked backup (`read.dart`) into the demo's stores, after the person said so (the
// app's `backup/restore.ts`). Each part is all or nothing: it was checked whole before anything
// is written, and a write that fails half way undoes what that part wrote - the part is then
// failed, and the others go on. Nothing of the person's is lost to a restore:
//
// - chats are merged by id: of two with one id, the one updated later stays;
// - a file never replaces one: a name that is taken gets a free one beside it, and a file with
//   the very same bytes is not written twice;
// - a skill of a name the person has is replaced only when they said so;
// - an MCP server already in the list (its address) stays as it is;
// - a note the assistant has already is not added twice, and when the notes are full the rest is
//   left out (counted, and said);
// - a lesson of a name the assistant has here stays as it is here;
// - a provider key saved here stays (this device has its own);
// - the settings and the model choice are the backup's (the dialog says so first).

import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';

import '../app/tuning.dart' show tuningKey;
import '../memory/facts.dart';
import '../servers/gateway.dart';
import '../servers/in_use.dart' show ModelUse;
import '../servers/own_server.dart';
import '../servers/plain_http.dart';
import '../servers/server_secrets.dart' show serverRefPattern;
import '../settings/demo_settings.dart';
import '../settings/site_keys.dart';
import '../skills/import.dart';
import 'format.dart';
import 'read.dart';

/// Where a backup is written (the demo's stores: `io.dart`; fakes in the tests).
abstract class RestoreTarget {
  Future<ChatRecord?> chat(String id);
  Future<void> putChat(ChatRecord record);
  Future<void> deleteChat(String id);
  Future<List<StoredMessage>> memory(String id);
  Future<void> setMemory(String id, List<StoredMessage> messages);

  Future<void> writeSettings(Map<String, Object?> set);

  /// The sites with keys as the settings here have them; their header values, in the vault.
  Future<List<SiteKeyRecord>> siteKeys();
  Future<bool> hasSiteValues(SiteKeyRecord record);
  Future<void> saveSiteValues(String host, Map<String, String> values);
  Future<void> deleteSiteValues(String host);

  Future<void> writeModel(Map<String, Object?> stored);

  /// The model choice as stored here, or null: none yet.
  Future<Map<String, Object?>?> currentModel();

  /// The role choices (`ModelListings`' `_roles` record) as stored here, and written ([value]
  /// null: removed).
  Future<Map<String, Object?>?> roleChoices();
  Future<void> writeRoleChoices(Map<String, Object?>? value);

  /// The models' fine settings, by `provider|id`.
  Future<Map<String, Object?>> tunings();
  Future<void> writeTunings(Map<String, Object?> value);

  Future<List<SkillDraft>> ownSkills();

  /// Null when it was kept; its refusal in words otherwise.
  Future<String?> saveSkill(SkillDraft skill, {required bool replace});
  Future<void> removeSkill(String name);

  List<McpServerSpec> servers();
  Future<void> addServer(McpServerSpec spec, Map<String, String>? headers);
  Future<void> removeServer(String name);

  /// The note put back, or its problem.
  Future<({Fact? fact, FactProblem? problem})> putBackFact(Fact fact);
  Future<void> removeFact(String id);

  Future<List<String>> lessonNames();
  Future<void> saveLesson(Skill lesson);
  Future<void> removeLesson(String name);

  Future<({Uint8List bytes, bool text})?> readFile(String path);
  Future<void> writeFile(
    String path,
    Uint8List bytes, {
    required bool text,
    required String mimeType,
  });
  Future<void> deleteFile(String path);

  /// Every file's path in the workspace.
  Future<List<String>> filePaths();

  Future<List<String>> keyRefs();
  Future<void> saveKey(BackupKey key);
  Future<void> deleteKey(String ref);
}

/// What the person chose to restore.
class RestoreChoice {
  const RestoreChoice({
    this.chats = true,
    this.settings = true,
    this.models = true,
    this.skills = true,
    this.mcp = true,
    this.facts = true,
    this.lessons = true,
    this.files = true,
    this.replaceSkills = false,
    this.keys,
    this.modelPatch = const {},
    this.siteHeaders = const {},
  });
  final bool chats;
  final bool settings;
  final bool models;
  final bool skills;
  final bool mcp;
  final bool facts;
  final bool lessons;
  final bool files;
  final bool replaceSkills;

  /// What the passphrase opened, checked (`checkKeys`).
  final ({List<BackupKey> keys, Map<String, Map<String, String>> headers})? keys;

  /// A web backup's keys carry what this app keeps in the model choice (`checkWebKeys`): the
  /// regions of Qwen and Kimi (`regions`, each written only with its key: a key kept here keeps
  /// its own region) and the person's servers (`servers`, added beside the ones here).
  final Map<String, Object?> modelPatch;

  /// The header values of the sites with keys, by host, checked (`checkSiteValues`): restored
  /// with [keys].
  final Map<String, Map<String, String>> siteHeaders;
}

/// One part's outcome: its counts, or failed (nothing of it kept).
class Outcome {
  const Outcome.ok(this.counts) : ok = true;
  const Outcome.failed() : ok = false, counts = const {};
  final bool ok;
  final Map<String, int> counts;
  int operator [](String k) => counts[k] ?? 0;
}

class RestoreResult {
  final Map<String, Outcome> parts = {};
  Outcome? operator [](String part) => parts[part];
}

/// The agent's memory of a chat, from its messages: what a person and the assistant said.
List<StoredMessage> memoryOf(ChatRecord record) => [
  for (final m in record.messages)
    if ((m['role'] == 'user' || m['role'] == 'assistant') &&
        m['content'] is String &&
        (m['content'] as String).trim().isNotEmpty &&
        m['error'] != true)
      StoredMessage(role: m['role']! as String, content: m['content']! as String),
];

Future<Outcome> _allOrNothing(
  Future<Map<String, int>> Function(void Function(Future<void> Function()) undo) part,
) async {
  final undos = <Future<void> Function()>[];
  try {
    return Outcome.ok(await part(undos.add));
  } on Object {
    for (final step in undos.reversed) {
      try {
        await step();
      } on Object {
        // Best effort: the part is reported failed either way.
      }
    }
    return const Outcome.failed();
  }
}

bool _same(Uint8List a, Uint8List b) {
  if (a.length != b.length) return false;
  for (var i = 0; i < a.length; i++) {
    if (a[i] != b[i]) return false;
  }
  return true;
}

/// The longest file name the app makes (`FILE_LIMITS.maxNameChars`).
const maxFileNameChars = 80;

/// The [n]th free name beside [path], as the app's `freeName` makes it: `notes-2.md`,
/// `notes-3.md`, … - an extension of up to 12 characters kept, the stem cut so the name stays
/// within [maxFileNameChars].
String besideName(String path, int n) {
  final slash = path.lastIndexOf('/');
  final dir = path.substring(0, slash + 1);
  final name = path.substring(slash + 1);
  final dot = name.lastIndexOf('.');
  final ext = dot > 0 && name.length - dot <= 12 ? name.substring(dot) : '';
  final stem = ext.isEmpty ? name : name.substring(0, dot);
  final suffix = '-$n$ext';
  final keep = (maxFileNameChars - suffix.length).clamp(1, stem.length);
  return '$dir${stem.substring(0, keep)}$suffix';
}

Future<RestoreResult> restoreBackup(
  OpenedBackup backup,
  RestoreChoice choice,
  RestoreTarget target,
) async {
  final result = RestoreResult();
  // The backup's servers beside the ones here: a web backup's come with its keys (the web keeps
  // their addresses there), this app's with the model choice.
  final models = backup.models;
  final web = backup.web;
  final incoming = web != null
      ? OwnServer.listFromStored(choice.modelPatch['servers'])
      : choice.models && models != null && models.ok && models.value!.isNotEmpty
      ? ModelChoice.fromStored(models.value!.single).servers
      : const <OwnServer>[];
  final current = ModelChoice.fromStored(await target.currentModel());
  final merged = mergeServers(current.servers, incoming);
  // One gateway: the one here stays, else the backup's.
  final gateway =
      current.gateway ??
      (web != null
          ? GatewayConnection.fromStored(choice.modelPatch['gateway'])
          : choice.models && models != null && models.ok && models.value!.isNotEmpty
          ? ModelChoice.fromStored(models.value!.single).gateway
          : null);
  // A server of the backup under the id it has here.
  String providerHere(String provider) {
    if (!isServerProvider(provider)) return provider;
    final id = merged.ids[serverIdOf(provider)];
    return id == null ? provider : serverProvider(id);
  }

  // The role choices with each provider under the name it has here, those not [here] left out.
  Map<String, Object?> rolesHere(Map<String, Object?> roles, bool Function(String provider) here) {
    Map<String, Object?>? moved(Object? choice) {
      if (choice is! Map) return null;
      final provider = choice['provider'];
      if (provider is! String) return null;
      final to = providerHere(provider);
      return here(to) ? {'provider': to, 'id': choice['id']} : null;
    }

    final tiers = roles['roles'];
    return {
      'roles': {
        if (tiers is Map)
          for (final e in tiers.entries) '${e.key}': ?moved(e.value),
      },
      'across': ?roles['across'],
      'chat': ?moved(roles['chat']),
    };
  }

  // The fine settings here with the backup's laid over them, a model's by its provider as it is
  // here; one of a provider not [here] left out.
  Map<String, Object?> tuningsHere(
    Map<String, Object?> kept,
    bool Function(String provider) here,
  ) => {
    ...kept,
    for (final e in backup.tunings.entries)
      if (e.key.split('|') case [final provider, ...final id])
        if (here(providerHere(provider))) tuningKey(providerHere(provider), id.join('|')): e.value,
  };

  final chats = backup.chats;
  if (choice.chats && chats != null && chats.ok) {
    result.parts['chats'] = await _allOrNothing((undo) async {
      final c = {'added': 0, 'updated': 0, 'kept': 0};
      for (final chat in chats.value!) {
        final before = await target.chat(chat.id);
        if (before != null && before.updatedAt >= chat.updatedAt) {
          c['kept'] = c['kept']! + 1;
          continue;
        }
        final memory = await target.memory(chat.id);
        undo(() async {
          if (before != null) {
            await target.putChat(before);
          } else {
            await target.deleteChat(chat.id);
          }
          await target.setMemory(chat.id, memory);
        });
        await target.putChat(chat);
        await target.setMemory(chat.id, memoryOf(chat));
        c[before != null ? 'updated' : 'added'] = c[before != null ? 'updated' : 'added']! + 1;
      }
      return c;
    });
  }
  final files = backup.files;
  if (choice.files && files != null && files.ok) {
    result.parts['files'] = await _allOrNothing((undo) async {
      final c = {'added': 0, 'renamed': 0, 'same': 0};
      // A name is taken whatever its case (as the app's `place`: Windows and macOS ignore it).
      final taken = {for (final p in await target.filePaths()) p.toLowerCase(): p};
      for (final (info, bytes) in backupFiles(backup)) {
        var path = info.path;
        var written = true;
        for (var n = 2; ; n++) {
          final there = taken[path.toLowerCase()];
          if (there == null) break;
          if (there == path) {
            final here = await target.readFile(path);
            if (here != null && _same(here.bytes, bytes)) {
              written = false;
              break;
            }
          }
          if (n > 9999) throw StateError('no free name beside ${info.path}');
          path = besideName(info.path, n);
        }
        if (!written) {
          c['same'] = c['same']! + 1;
          continue;
        }
        final placed = path;
        undo(() => target.deleteFile(placed));
        await target.writeFile(placed, bytes, text: info.text, mimeType: info.mimeType);
        taken[placed.toLowerCase()] = placed;
        c['added'] = c['added']! + 1;
        if (placed != info.path) c['renamed'] = c['renamed']! + 1;
      }
      return c;
    });
  }
  final skills = backup.skills;
  if (choice.skills && skills != null && skills.ok) {
    result.parts['skills'] = await _allOrNothing((undo) async {
      final c = {'added': 0, 'replaced': 0, 'kept': 0};
      final before = await target.ownSkills();
      for (final skill in skills.value!) {
        final own = before.where((s) => s.name == skill.name).firstOrNull;
        if (own != null && !choice.replaceSkills) {
          c['kept'] = c['kept']! + 1;
          continue;
        }
        final problem = await target.saveSkill(skill, replace: own != null);
        if (problem != null) throw StateError(problem);
        undo(() async {
          if (own != null) {
            await target.saveSkill(own, replace: true);
          } else {
            await target.removeSkill(skill.name);
          }
        });
        c[own != null ? 'replaced' : 'added'] = c[own != null ? 'replaced' : 'added']! + 1;
      }
      return c;
    });
  }
  final mcp = backup.mcp;
  if (choice.mcp && mcp != null && mcp.ok) {
    result.parts['mcp'] = await _allOrNothing((undo) async {
      final c = {'added': 0, 'kept': 0, 'signIn': 0, 'noHeaders': 0, 'allowed': 0};
      final here = target.servers();
      final names = [for (final s in here) s.name];
      for (final server in mcp.value!) {
        if (here.any((s) => s.url == server.spec.url)) {
          c['kept'] = c['kept']! + 1;
          continue;
        }
        // Another server has the name, or it is one of the app's own: a new one is made.
        final name = names.contains(server.spec.name) || isReservedServerName(server.spec.name)
            ? mcpServerNameOf(server.spec.name, server.spec.url, names, reserve: true)
            : server.spec.name;
        names.add(name);
        // A server renamed here: its tools' rules follow its new name (`<server>__<tool>`).
        final old = '${server.spec.name}__';
        final spec = McpServerSpec.fromJson({
          ...server.spec.toJson(),
          'name': name,
          'toolPermissions': {
            for (final e in server.spec.toolPermissions.entries)
              (e.key.startsWith(old) ? '${name}__${e.key.substring(old.length)}' : e.key):
                  e.value.name,
          },
        })!;
        Map<String, String>? headers;
        if (spec.auth == McpAuthKind.headers) {
          headers = choice.keys?.headers[server.spec.name];
          if (headers == null) c['noHeaders'] = c['noHeaders']! + 1;
        }
        if (spec.auth == McpAuthKind.oauth) c['signIn'] = c['signIn']! + 1;
        c['allowed'] =
            c['allowed']! +
            spec.toolPermissions.values.where((p) => p == ToolPermission.allow).length;
        undo(() => target.removeServer(name));
        await target.addServer(spec, headers);
        c['added'] = c['added']! + 1;
      }
      return c;
    });
  }
  final facts = backup.facts;
  if (choice.facts && facts != null && facts.ok) {
    result.parts['facts'] = await _allOrNothing((undo) async {
      final c = {'added': 0, 'kept': 0, 'full': 0};
      for (final fact in facts.value!) {
        final put = await target.putBackFact(fact);
        final kept = put.fact;
        if (kept != null) {
          undo(() => target.removeFact(kept.id));
          c['added'] = c['added']! + 1;
        } else if (put.problem == FactProblem.duplicate) {
          c['kept'] = c['kept']! + 1;
        } else if (put.problem == FactProblem.full || put.problem == FactProblem.tokens) {
          c['full'] = c['full']! + 1;
        } else {
          throw StateError('${put.problem}');
        }
      }
      return c;
    });
  }
  final lessons = backup.lessons;
  if (choice.lessons && lessons != null && lessons.ok) {
    result.parts['lessons'] = await _allOrNothing((undo) async {
      final c = {'added': 0, 'kept': 0, 'full': 0};
      final here = (await target.lessonNames()).toSet();
      for (final lesson in lessons.value!) {
        if (here.contains(lesson.name)) {
          c['kept'] = c['kept']! + 1;
          continue;
        }
        if (here.length >= maxLessons) {
          c['full'] = c['full']! + 1;
          continue;
        }
        undo(() => target.removeLesson(lesson.name));
        await target.saveLesson(lesson);
        here.add(lesson.name);
        c['added'] = c['added']! + 1;
      }
      return c;
    });
  }
  final keys = choice.keys;
  if (keys != null) {
    result.parts['keys'] = await _allOrNothing((undo) async {
      final c = {'added': 0, 'kept': 0};
      final here = (await target.keyRefs()).toSet();
      for (var key in keys.keys) {
        if (serverRefPattern.firstMatch(key.ref) case final m?) {
          // A server's key goes with its server, under the id it has here: with no such server,
          // or one at another address, it is not kept.
          final was = m[1]!;
          final id = incoming.any((s) => s.id == was) ? merged.ids[was] : was;
          final server = merged.servers.where((s) => s.id == id).firstOrNull;
          // (In a browser a plain-http server of another computer keeps no key.)
          if (server == null ||
              credentialOriginOf(key.provider, server.url, plainHttp: plainHttpServers) !=
                  key.origin) {
            continue;
          }
          key = BackupKey('server-$id${m[2] ?? ''}', key.provider, key.origin, key.key);
        }
        // The gateway's secrets go with its address: with none, or another one here, not kept.
        if ((key.ref == gatewayTokenRef || key.ref == gatewayAccessRef) &&
            (gateway == null || credentialOriginOf(key.provider, gateway.url) != key.origin)) {
          continue;
        }
        if (here.contains(key.ref)) {
          c['kept'] = c['kept']! + 1;
          continue;
        }
        final ref = key.ref;
        undo(() => target.deleteKey(ref));
        await target.saveKey(key);
        c['added'] = c['added']! + 1;
      }
      // A site's values go to the site as it will be here: the one kept, or the backup's where
      // its settings are restored (written after this). One with no record, or that sends other
      // headers, takes none, and a key already here stays.
      final sites = choice.siteHeaders.isEmpty
          ? const <SiteKeyRecord>[]
          : mergeSites(
              await target.siteKeys(),
              choice.settings && (backup.settings?.ok ?? false)
                  ? parseSiteKeys(backup.settings!.value!['siteKeys']) ?? const []
                  : const [],
            );
      for (final e in choice.siteHeaders.entries) {
        final record = sites.where((s) => s.host == e.key).firstOrNull;
        if (record == null || !fitsRecord(record, e.value)) continue;
        if (await target.hasSiteValues(record)) {
          c['kept'] = c['kept']! + 1;
          continue;
        }
        undo(() => target.deleteSiteValues(record.host));
        await target.saveSiteValues(record.host, e.value);
        c['added'] = c['added']! + 1;
      }
      final patch = choice.modelPatch;
      if (patch.isNotEmpty) {
        final added = {
          for (final k in keys.keys)
            if (!here.contains(k.ref)) k.ref,
        };
        final before = await target.currentModel();
        final model = ModelChoice.fromStored(before);
        final regions = {
          ...model.regions,
          if (patch['regions'] case final Map<String, String> r)
            for (final e in r.entries)
              if (added.contains(e.key)) e.key: e.value,
        };
        undo(() => target.writeModel(before ?? const ModelChoice().toStored()));
        await target.writeModel(
          model
              .copyWith(regions: regions, servers: merged.servers, gateway: () => gateway)
              .toStored(),
        );
      }
      return c;
    });
  }
  if (choice.models && web != null && models != null && models.ok) {
    // A web backup: the chat's provider into the model choice kept here (its typed ids, servers
    // and regions stay), and the role choices and the fine settings of the providers this app has.
    result.parts['models'] = await _allOrNothing((undo) async {
      final before = await target.currentModel();
      final roles = await target.roleChoices();
      final tunings = await target.tunings();
      undo(() async {
        await target.writeModel(before ?? const ModelChoice().toStored());
        await target.writeRoleChoices(roles);
        await target.writeTunings(tunings);
      });
      final now = ModelChoice.fromStored(await target.currentModel());
      // A server or gateway that did not come with the backup (no passphrase) and is not here:
      // not picked.
      bool here(String provider) => isGatewayProvider(provider)
          ? now.gateway != null
          : !isServerProvider(provider) || now.servers.any((s) => s.provider == provider);
      if (models.value!.isNotEmpty) {
        final id = providerHere(ModelChoice.fromStored(models.value!.single).id);
        if (here(id)) await target.writeModel(now.copyWith(id: id).toStored());
      }
      if (web.roles case final roles?) {
        await target.writeRoleChoices(rolesHere(roles, here));
      }
      if (backup.tunings.isNotEmpty) await target.writeTunings(tuningsHere(tunings, here));
      return {'restored': 1};
    });
  } else if (choice.models && models != null && models.ok && models.value!.isNotEmpty) {
    // This app's: its model choice, the servers here kept beside its own, the roles' models and
    // the models' fine settings.
    result.parts['models'] = await _allOrNothing((undo) async {
      final next = ModelChoice.fromStored(models.value!.single);
      final before = await target.currentModel();
      final roles = await target.roleChoices();
      final tunings = await target.tunings();
      undo(() async {
        await target.writeModel(before ?? const ModelChoice().toStored());
        await target.writeRoleChoices(roles);
        await target.writeTunings(tunings);
      });
      await target.writeModel(
        next
            .copyWith(id: providerHere(next.id), servers: merged.servers, gateway: () => gateway)
            .toStored(),
      );
      bool here(String provider) => isGatewayProvider(provider)
          ? gateway != null
          : !isServerProvider(provider) || merged.servers.any((s) => s.provider == provider);
      if (backup.roles case final kept?) await target.writeRoleChoices(rolesHere(kept, here));
      if (backup.tunings.isNotEmpty) await target.writeTunings(tuningsHere(tunings, here));
      return {'restored': 1};
    });
  }
  final settings = backup.settings;
  if (choice.settings && settings != null && settings.ok) {
    result.parts['settings'] = await _allOrNothing((undo) async {
      // The web keeps a server's and the gateway's choice of models in its settings: one here
      // that has none takes the backup's.
      final chosen = {
        for (final e in web?.serverModels.entries ?? const <MapEntry<String, ModelUse>>[])
          merged.ids[e.key] ?? e.key: e.value,
      };
      final gatewayChosen = web?.gatewayModels;
      final kept = chosen.isEmpty && gatewayChosen == null ? null : await target.currentModel();
      final model = ModelChoice.fromStored(kept);
      final forServers = model.servers.any((s) => s.models == null && chosen.containsKey(s.id));
      final forGateway =
          gatewayChosen != null && model.gateway != null && model.gateway!.models == null;
      if (forServers || forGateway) {
        undo(() => target.writeModel(kept ?? const ModelChoice().toStored()));
        await target.writeModel(
          model
              .copyWith(
                servers: [
                  for (final s in model.servers)
                    s.models == null ? s.copyWith(models: chosen[s.id]) : s,
                ],
                gateway: forGateway ? () => model.gateway!.copyWith(models: gatewayChosen) : null,
              )
              .toStored(),
        );
      }
      // The sites with keys as the servers: a key here is kept, so its record stays as it is.
      final sites = mergeSites(
        await target.siteKeys(),
        parseSiteKeys(settings.value!['siteKeys']) ?? const [],
      );
      await target.writeSettings({
        for (final e in settings.value!.entries)
          e.key: switch (e.value) {
            final String v => providerHere(v),
            // GUARD: a file grants no server its sound: only the person does, on this device.
            final List<Object?> v when e.key == 'voiceChatConsent' => [
              for (final k in v)
                if (k is String && k.startsWith('provider:')) k,
            ],
            final v => v,
          },
        if (sites.isNotEmpty) 'siteKeys': [for (final k in sites) k.toJson()],
      });
      return {'restored': 1};
    });
  }
  return result;
}
