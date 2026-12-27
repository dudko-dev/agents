// The person's own OpenAI-compatible servers, as the web app keeps them (`providers/servers.ts`
// and the server half of its key form, `providers/local.ts`): several, each with a name, an
// address, an optional key and extra headers, the way its models call tools and what it can make.
// Each is a provider of its own (`local:<id>`). Nothing here is secret: the key and the headers'
// values are in the vault only (`server_secrets.dart`).

import 'dart:math';

import 'package:dudko_agent/dudko_agent.dart';

import '../settings/demo_settings.dart' show storableAddress, storableText;
import 'in_use.dart' show ModelUse;
import 'plain_http.dart';

/// The most servers (the web's `MAX_SERVERS`).
const maxServers = 12;

/// The longest name (the web's `MAX_SERVER_NAME`).
const maxServerName = 40;

/// The id of the server that was the app's single one before there were several (the web's
/// `MIGRATED_SERVER_ID`).
const migratedServerId = 'main';

final _serverId = RegExp(r'^[a-z0-9]{1,24}$');

/// The window range of a server's form (the web's `LOCAL_WINDOW_RANGE`).
const _windowMin = 2048;
const _windowMax = 10000000;

/// One of the person's servers.
class OwnServer {
  const OwnServer({
    required this.id,
    required this.name,
    required this.url,
    this.nativeTools = false,
    this.vision = false,
    this.window,
    this.imageModel = '',
    this.imageEdits = false,
    this.speechModel = '',
    this.model = '',
    this.models,
  });

  /// `[a-z0-9]{1,24}`.
  final String id;

  /// The person's name for it (one line, at most 40 characters).
  final String name;

  /// Its checked base URL (`checkLocalUrl`). One saved by an earlier version may break a rule of
  /// today's: it is kept, and every request to it is refused with the reason.
  final String url;

  /// Its models call tools natively (else through instructions, the default).
  final bool nativeTools;

  /// Its models also read pictures (the person's word).
  final bool vision;

  /// The window it was started with, when a web backup carried one.
  final int? window;

  final String imageModel;
  final bool imageEdits;
  final String speechModel;

  /// A model id the person typed: offered with the listed ones, and the only one when the server
  /// lists none ('' : none typed).
  final String model;

  /// Which of its listed models the app may use (`ServerEntry.models`); null: not chosen - all of
  /// them when it lists 200 or fewer, only the person's own picks above that.
  final ModelUse? models;

  /// `local:<id>`.
  String get provider => serverProvider(id);

  /// Where its key and its extra headers are in the vault.
  String get keyRef => 'server-$id';
  String get headersRef => 'server-$id-headers';

  /// The server as the core takes it: the key and the headers by their refs.
  ServerSpec get spec => ServerSpec(
    id: id,
    name: name,
    baseUrl: url,
    keyRef: keyRef,
    headersRef: headersRef,
    tools: nativeTools ? ServerToolMode.native : ServerToolMode.prompted,
    vision: vision,
    window: window,
    imageModel: imageModel.isEmpty ? null : imageModel,
    imageEdits: imageEdits,
    speechModel: speechModel.isEmpty ? null : speechModel,
    plainHttp: plainHttpServers,
  );

  OwnServer copyWith({String? id, String? name, String? url, String? model, ModelUse? models}) =>
      OwnServer(
        id: id ?? this.id,
        name: name ?? this.name,
        url: url ?? this.url,
        nativeTools: nativeTools,
        vision: vision,
        window: window,
        imageModel: imageModel,
        imageEdits: imageEdits,
        speechModel: speechModel,
        model: model ?? this.model,
        models: models ?? this.models,
      );

  /// The web's field names, only what is not the default. Never a key, never a header.
  Map<String, Object?> toStored() => {
    'id': id,
    'name': name,
    'baseUrl': storableAddress(url) ?? '',
    if (nativeTools) 'tools': 'native',
    if (vision) 'images': 'yes',
    'window': ?window?.toString(),
    'imageModel': ?storableText(imageModel),
    if (imageEdits) 'imageEdits': 'yes',
    'speechModel': ?storableText(speechModel),
    'model': ?storableText(model),
    'models': ?models?.toJson(),
  };

  static OwnServer? fromStored(Object? raw) {
    if (raw is! Map) return null;
    final id = raw['id'];
    final url = raw['baseUrl'];
    if (id is! String || !_serverId.hasMatch(id) || url is! String) return null;
    final address = storableAddress(url);
    if (address == null) return null;
    final name = raw['name'];
    final clean = name is String ? cleanServerName(name) : '';
    String text(String key) => raw[key] is String ? storableText(raw[key] as String) ?? '' : '';
    final window = raw['window'] is String ? int.tryParse(raw['window'] as String) : null;
    return OwnServer(
      id: id,
      name: clean.isEmpty ? id : clean,
      url: address,
      nativeTools: raw['tools'] == 'native',
      vision: raw['images'] == 'yes',
      window: window != null && window >= _windowMin && window <= _windowMax ? window : null,
      imageModel: text('imageModel'),
      imageEdits: raw['imageEdits'] == 'yes',
      speechModel: text('speechModel'),
      model: text('model'),
      models: ModelUse.parse(raw['models']),
    );
  }

  /// A stored list: an entry that does not fit is left out, an id only once, at most
  /// [maxServers].
  static List<OwnServer> listFromStored(Object? value) {
    if (value is! List) return const [];
    final out = <OwnServer>[];
    for (final raw in value) {
      final server = fromStored(raw);
      if (server == null || out.any((s) => s.id == server.id)) continue;
      out.add(server);
      if (out.length >= maxServers) break;
    }
    return out;
  }
}

/// An id no server of [taken] has (never `main` or `voice`, the web's own).
String newServerId(Iterable<String> taken, [Random? random]) {
  final used = {...taken, migratedServerId, 'voice'};
  final r = random ?? Random.secure();
  const digits = '0123456789abcdefghijklmnopqrstuvwxyz';
  while (true) {
    final id = [for (var i = 0; i < 6; i++) digits[r.nextInt(36)]].join();
    if (!used.contains(id)) return id;
  }
}

/// A server's address as a name (the web's `addressName`): its host and port.
String addressName(String address) {
  final checked = checkLocalUrl(address, plainHttp: plainHttpServers);
  final text = checked.ok ? Uri.parse(checked.url!).authority : address.trim();
  final name = cleanServerName(text);
  return name.isEmpty ? 'Server' : name;
}

/// Another of [servers] than [id] has this name (case ignored).
bool serverNameTaken(Iterable<OwnServer> servers, String id, String name) {
  final wanted = cleanServerName(name).toLowerCase();
  return wanted.isNotEmpty && servers.any((s) => s.id != id && s.name.toLowerCase() == wanted);
}

/// [name], or with `(2)`, `(3)`… when another of [servers] has it.
String uniqueServerName(Iterable<OwnServer> servers, String id, String name) {
  var out = cleanServerName(name);
  for (var n = 2; serverNameTaken(servers, id, out); n++) {
    final tail = ' ($n)';
    final head = cleanServerName(name);
    out =
        '${head.length + tail.length > maxServerName ? head.substring(0, maxServerName - tail.length).trim() : head}$tail';
  }
  return out;
}

/// A backup's servers ([incoming]) beside the ones [here], which stay as they are: one with the
/// same id and address is the same server (and takes the backup's choice of its models when none
/// was made here); one whose id another address has here gets another id
/// (the same one at every restore of the backup). `ids`: the id each of the backup's has here; one
/// over [maxServers] is not in it.
({List<OwnServer> servers, Map<String, String> ids}) mergeServers(
  List<OwnServer> here,
  List<OwnServer> incoming,
) {
  final servers = [...here];
  final ids = <String, String>{};
  for (final server in incoming) {
    final stem = server.id.length > 20 ? server.id.substring(0, 20) : server.id;
    for (var n = 1; ; n++) {
      final id = n == 1 ? server.id : '${stem}r$n';
      final there = servers.where((s) => s.id == id).firstOrNull;
      if (there != null) {
        if (there.url != server.url) continue;
        if (there.models == null && server.models != null) {
          servers[servers.indexOf(there)] = there.copyWith(models: server.models);
        }
        ids[server.id] = id;
        break;
      }
      if (servers.length >= maxServers) break;
      servers.add(server.copyWith(id: id, name: uniqueServerName(servers, id, server.name)));
      ids[server.id] = id;
      break;
    }
  }
  return (servers: servers, ids: ids);
}
