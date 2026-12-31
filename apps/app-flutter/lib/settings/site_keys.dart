// Sites with access set up (Settings → Tools), as the web app has them (`agent/site-keys.ts`,
// `state/site-keys.ts`): the headers sent with each request to one exact host - a Bearer token,
// an API key -, and whether the assistant may change data there. The settings keep what is not
// secret (`siteKeys`: the host, the headers' NAMES, the permission); the values are in the vault
// the model keys are in, one record per host, and reach a run through the core's
// `egress.siteHeaders`, as a function that reads them for each request. Only a person sets one up:
// no tool, no chat and no self-setting knows of it.
//
// The rules of a host, a header's name and a value are the core's (`siteEntryProblem`,
// `siteHeaderNameProblem`, `siteHeaderValueProblem`), which refuses the whole agent over one bad
// entry: what is kept passes them. A security boundary: every guard has a `guard:` test in
// `test/site_keys_test.dart` and a mutation check.
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show SecretVault;

import 'sites.dart' show siteOf;

/// What of a site with a key is not secret: what the settings keep.
class SiteKeyRecord {
  const SiteKeyRecord({
    required this.host,
    required this.headers,
    this.bearer = false,
    this.write = false,
  });

  /// One exact public host name.
  final String host;

  /// The names of the headers sent - never a value.
  final List<String> headers;

  /// `Authorization` was typed as a token: the form shows it so.
  final bool bearer;

  /// POST, PUT, PATCH and DELETE are permitted.
  final bool write;

  Map<String, Object?> toJson() => {
    'host': host,
    'headers': [...headers],
    if (bearer) 'bearer': true,
    if (write) 'write': true,
  };
}

/// The most sites with a key.
const siteKeysMax = 20;

bool isAuthorization(String name) => name.toLowerCase() == 'authorization';

/// Whether a site of the list can have a key: one exact public name as it is kept (lower case, no
/// final dot), no `*.`, no address.
bool canHaveKey(String host) =>
    host == host.toLowerCase() && !host.endsWith('.') && siteEntryProblem(host: host) == null;

/// What a person typed as the address of a site with a key; null: not one exact host.
String? keyHostOf(String text) {
  final site = siteOf(text).site;
  return site != null && canHaveKey(site) ? site : null;
}

/// A value a header can hold: one line of printable ASCII, not empty once trimmed.
bool isSiteValue(Object? value) => siteHeaderValueProblem(value) == null;

/// Values under exactly [record]'s names, each one the core sends.
bool fitsRecord(SiteKeyRecord record, Map<String, String> values) =>
    values.length == record.headers.length &&
    record.headers.every(values.containsKey) &&
    values.values.every(isSiteValue);

/// The sites with keys here and a backup's: one here stays as it is (its key is here), the
/// others are added (the web's `mergeSites`).
List<SiteKeyRecord> mergeSites(List<SiteKeyRecord> here, List<SiteKeyRecord> added) => [
  ...here,
  for (final k in added)
    if (!here.any((h) => h.host == k.host)) k,
].take(siteKeysMax).toList();

bool _isNames(String host, Object? value) =>
    value is List &&
    value.every((n) => n is String && findSecret(n) == null) &&
    siteEntryProblem(host: host, headers: value.cast<String>()) == null;

/// The stored records, as they may be kept: an entry that would not pass the core's rules is
/// dropped. Null where there is no list at all - a record or a backup that does not know the
/// field, which chose nothing.
List<SiteKeyRecord>? parseSiteKeys(Object? value) {
  if (value is! List) return null;
  final out = <SiteKeyRecord>[];
  for (final entry in value) {
    if (entry is! Map) continue;
    final host = entry['host'];
    final headers = entry['headers'];
    if (host is! String || keyHostOf(host) != host) continue;
    if (!_isNames(host, headers) || out.any((k) => k.host == host)) continue;
    final names = (headers as List).cast<String>();
    out.add(
      SiteKeyRecord(
        host: host,
        headers: List.unmodifiable(names),
        bearer: entry['bearer'] == true && names.any(isAuthorization),
        write: entry['write'] == true,
      ),
    );
  }
  return out.length > siteKeysMax ? out.sublist(0, siteKeysMax) : out;
}

final _bearerWord = RegExp(r'^bearer(\s+|$)', caseSensitive: false);

/// A token as typed, as its `Authorization` value: "Bearer " once, however it was pasted.
String bearerValue(String typed) {
  final token = typed.trim().replaceFirst(_bearerWord, '').trim();
  return token.isEmpty ? '' : 'Bearer $token';
}

/// The key form as the person filled it in.
class SiteKeyInput {
  const SiteKeyInput({
    required this.host,
    required this.bearer,
    required this.token,
    required this.headers,
    required this.write,
  });

  /// The address typed for a new site; a fixed host's own for one of the list.
  final String host;
  final bool bearer;

  /// The token, in the Bearer way; empty: the stored one stays.
  final String token;

  /// The custom headers (in the Bearer way, those beside `Authorization`).
  final List<({String name, String value})> headers;
  final bool write;
}

enum SiteKeyWhy {
  host,
  taken,
  full,
  token,
  badName,
  refused,
  twice,
  noName,
  noValue,
  badValue,
  many,
}

/// The record to keep and the values for the vault, or why not.
sealed class SiteKeyResult {
  const SiteKeyResult();
}

class SiteKeyMade extends SiteKeyResult {
  const SiteKeyMade(this.record, this.values);
  final SiteKeyRecord record;
  final Map<String, String> values;
}

class SiteKeyProblem extends SiteKeyResult {
  const SiteKeyProblem(this.why, {this.host = '', this.name = ''});
  final SiteKeyWhy why;
  final String host;
  final String name;
}

/// The record and the values of the form, or why not. [before]: the record being changed (null: a
/// new one). [stored]: its values now - an empty field of the form keeps the value of the header of
/// the same name, which the form never shows.
SiteKeyResult siteKeyOf(
  SiteKeyInput input,
  List<SiteKeyRecord> records, {
  SiteKeyRecord? before,
  Map<String, String>? stored,
}) {
  final host = before?.host ?? keyHostOf(input.host);
  if (host == null) return const SiteKeyProblem(SiteKeyWhy.host);
  if (before == null && records.any((k) => k.host == host)) {
    return SiteKeyProblem(SiteKeyWhy.taken, host: host);
  }
  if (before == null && records.length >= siteKeysMax) {
    return const SiteKeyProblem(SiteKeyWhy.full);
  }
  String? kept(String name) => stored?.entries
      .where((e) => e.key.toLowerCase() == name.toLowerCase())
      .map((e) => e.value)
      .firstOrNull;
  final pairs = <(String, String)>[];
  if (input.bearer) {
    final typed = input.token.trim();
    final value = typed.isNotEmpty
        ? bearerValue(typed)
        : (before?.bearer ?? false)
        ? kept('authorization')
        : null;
    if (value == null || value.isEmpty) return const SiteKeyProblem(SiteKeyWhy.token);
    if (!isSiteValue(value)) return const SiteKeyProblem(SiteKeyWhy.badValue);
    pairs.add(('Authorization', value));
  }
  final rows = [
    for (final row in input.headers)
      if (!(input.bearer && isAuthorization(row.name.trim()))) row,
  ];
  // A row added and left empty says nothing; alone in the custom way, it is what is missing.
  final filled = [
    for (final row in rows)
      if (row.name.trim().isNotEmpty || row.value.trim().isNotEmpty) row,
  ];
  if (!input.bearer && filled.isEmpty) return const SiteKeyProblem(SiteKeyWhy.noName);
  for (final row in filled) {
    final name = row.name.trim();
    if (name.isEmpty) return const SiteKeyProblem(SiteKeyWhy.noName);
    final secret = findSecret(name) != null;
    final wrong = switch (siteHeaderNameProblem(name)) {
      SiteHeaderNameProblem.name => SiteKeyWhy.badName,
      SiteHeaderNameProblem.refused => SiteKeyWhy.refused,
      null => secret ? SiteKeyWhy.badName : null,
    };
    // A key typed into the name's field is not said back.
    if (wrong != null) {
      final shown = secret ? '…' : name.substring(0, name.length > 40 ? 40 : name.length);
      return SiteKeyProblem(wrong, name: shown);
    }
    if (pairs.any((p) => p.$1.toLowerCase() == name.toLowerCase())) {
      return SiteKeyProblem(SiteKeyWhy.twice, name: name);
    }
    final typed = row.value.trim();
    final value = typed.isNotEmpty ? typed : kept(name);
    if (value == null || value.isEmpty) return const SiteKeyProblem(SiteKeyWhy.noValue);
    if (!isSiteValue(value)) return const SiteKeyProblem(SiteKeyWhy.badValue);
    pairs.add((name, value));
  }
  if (pairs.length > siteHeadersMax) return const SiteKeyProblem(SiteKeyWhy.many);
  return SiteKeyMade(
    SiteKeyRecord(
      host: host,
      headers: [for (final (name, _) in pairs) name],
      bearer: input.bearer,
      write: input.write,
    ),
    {for (final (name, value) in pairs) name: value},
  );
}

// ── the values, in the vault of the model keys ───────────────────────────

const _secretPrefix = 'site-headers:';

/// The vault's record of a site's values.
String siteSecretId(String host) => '$_secretPrefix$host';

/// The values of a site, exactly the record's names; null where they are not all here.
Future<Map<String, String>?> readSiteHeaders(SecretVault vault, SiteKeyRecord record) async {
  try {
    final stored = await vault.getSecret(siteSecretId(record.host));
    if (stored == null) return null;
    final parsed = jsonDecode(stored);
    if (parsed is! Map || parsed.length != record.headers.length) return null;
    final values = <String, String>{
      for (final name in record.headers)
        if (parsed[name] case final String value) name: value,
    };
    return values.length == record.headers.length ? values : null;
  } on Object {
    return null;
  }
}

Future<void> setSiteHeaders(SecretVault vault, String host, Map<String, String> values) =>
    vault.setSecret(siteSecretId(host), jsonEncode(values));

Future<void> deleteSiteHeaders(SecretVault vault, String host) =>
    vault.deleteSecret(siteSecretId(host));

/// The hosts that have values here.
Future<Set<String>> siteKeyHosts(SecretVault vault) async => {
  for (final id in await vault.listSecretIds())
    if (id.startsWith(_secretPrefix)) id.substring(_secretPrefix.length),
};

/// A site's part of the core's `egress.siteHeaders`. The values are read for each request, as they
/// are THEN: a run that goes on sends nothing once the person deleted the site, switched reading
/// off or took the permission to change data back - whatever it was made with. [settings] gives the
/// switch and the sites as they are now.
EgressSiteHeaders siteHeadersOf(
  SiteKeyRecord built, {
  required ({bool egress, List<SiteKeyRecord> sites}) Function() settings,
  required SecretVault vault,
}) => EgressSiteHeaders(
  host: built.host,
  write: built.write,
  headers: () async {
    final now = settings();
    final record = now.egress ? now.sites.where((k) => k.host == built.host).firstOrNull : null;
    final values = record != null && (record.write || !built.write)
        ? await readSiteHeaders(vault, record)
        : null;
    // The core says only that the headers could not be read: nothing of this is shown.
    if (values == null) throw StateError('not set up any more');
    return values;
  },
);

/// The core's words for a request the browser let nothing through of (`web_fetch`).
const _notCompleted = 'egress failed: the request did not complete';

/// A `web_fetch` to a site with a key that did not complete: on the web, what a site that does not
/// accept requests from a browser (CORS) looks like, and one that is down. For the chat to say in
/// words. [output] is the failed call's: the error as the run threw it, or as a saved chat holds
/// it.
({String host, bool write})? blockedSite({
  required String name,
  required Object? input,
  required Object? output,
  required bool? ok,
  required List<SiteKeyRecord> keys,
}) {
  if (name != 'web_fetch' || ok != false || keys.isEmpty || input is! Map) return null;
  final said = output is Map ? output['message'] : output?.toString();
  if (said is! String || !said.startsWith(_notCompleted)) return null;
  final host = Uri.tryParse('${input['url']}')?.host.toLowerCase().replaceFirst(RegExp(r'\.$'), '');
  if (host == null || !keys.any((k) => k.host == host)) return null;
  final method = input['method'];
  return (host: host, write: method is String && method.toUpperCase() != 'GET');
}
