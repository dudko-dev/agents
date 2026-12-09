// The host side of the MCP Skills extension over this package's MCP client: a port of the MCP
// SDK's `SkillsClient` (`@modelcontextprotocol/client/ext/skills`), which the TypeScript cores use
// - `skills/list` (every page, each entry checked on its own and a bad one refused rather than the
// listing), `skills/get`, `resources/read` of a skill's file verified against its entry (listed,
// its size, its sha256 digest; for `SKILL.md` the frontmatter field by field), and
// `resources/directory/read` (every page) on a server that declared `directoryRead`. And the
// frontmatter reader the SDK verifies with: the YAML subset real skills use (block mappings and
// sequences; plain, quoted and block scalars; one-line flow collections; comments) with YAML 1.2
// core-schema typing - anything outside it throws instead of being read differently.

import 'dart:convert';

import '../abort.dart';
import 'skills.dart';
import 'transport.dart';

/// The methods of the extension.
const mcpSkillsListMethod = 'skills/list';
const mcpSkillsGetMethod = 'skills/get';
const mcpResourcesDirectoryReadMethod = 'resources/directory/read';

/// The extension's capability a server declared, or null.
Map<String, Object?>? mcpSkillsCapabilityOf(Map<String, Object?> capabilities) {
  final ext = capabilities['extensions'];
  if (ext is! Map) return null;
  final cap = ext[mcpSkillsExtension];
  return cap is Map ? cap.cast<String, Object?>() : null;
}

/// The most pages a listing walks (the SDK's `listMaxPages`).
const mcpSkillsListMaxPages = 100;

class McpSkillsClient implements McpSkillsClientLike {
  McpSkillsClient(this._transport, this._capabilities);
  final McpTransport _transport;
  final Map<String, Object?> _capabilities;

  bool get supported => mcpSkillsCapabilityOf(_capabilities) != null;

  @override
  bool get directoryRead =>
      supported && mcpSkillsCapabilityOf(_capabilities)?['directoryRead'] == true;

  Future<List<Object?>> _pages(
    String method,
    Map<String, Object?> params,
    String field,
    AbortSignal? signal,
  ) async {
    final items = <Object?>[];
    String? cursor;
    final seen = <String>{};
    for (var page = 0; page < mcpSkillsListMaxPages; page++) {
      final result = await _transport.request(method, {
        ...params,
        'cursor': ?cursor,
      }, signal: signal);
      final got = result[field];
      if (got is! List) throw FormatException('$method returned no $field');
      items.addAll(got);
      final next = result['nextCursor'];
      if (next is! String || next.isEmpty || !seen.add(next)) break;
      cursor = next;
    }
    return items;
  }

  @override
  Future<
    ({List<Map<String, Object?>> skills, List<({int index, String? uri, String reason})> invalid})
  >
  list() async {
    if (!supported) {
      return (
        skills: <Map<String, Object?>>[],
        invalid: <({int index, String? uri, String reason})>[],
      );
    }
    final values = await _pages(mcpSkillsListMethod, const {}, 'skills', null);
    return partitionMcpSkillEntries(values);
  }

  @override
  Future<Map<String, Object?>> get(String uri, {AbortSignal? signal}) async {
    if (!supported) {
      throw StateError(
        'Server does not support the $mcpSkillsExtension extension (required for $mcpSkillsGetMethod)',
      );
    }
    final result = await _transport.request(mcpSkillsGetMethod, {'uri': uri}, signal: signal);
    final checked = checkMcpSkillEntry(result['skill']);
    if (checked.skill == null || checked.problems.isNotEmpty) {
      throw FormatException(
        'skills/get returned an invalid entry for $uri: ${checked.problems.join('; ')}',
      );
    }
    if (_canonical(checked.skill!['uri'] as String) != _canonical(uri)) {
      throw FormatException('skills/get for $uri returned ${checked.skill!['uri']}');
    }
    return checked.skill!;
  }

  @override
  Future<({String? text, String? body, List<int> bytes})> read(
    Map<String, Object?> skill, [
    String? ref,
    AbortSignal? signal,
  ]) async {
    if (!supported) throw StateError('Server does not support the $mcpSkillsExtension extension');
    final problems = checkMcpSkillEntry(skill).problems;
    if (problems.isNotEmpty) {
      throw ArgumentError('${skill['uri']} is not a valid skill entry: ${problems.join('; ')}');
    }
    final target = _resolveTarget(skill, ref);
    final result = await _transport.request('resources/read', {'uri': target.uri}, signal: signal);
    final contents = result['contents'];
    Map<String, Object?>? content;
    if (contents is List) {
      for (final item in contents) {
        if (item is! Map || item['uri'] is! String) continue;
        if ((mcpSkillFileKey(target.root, item['uri'] as String) ?? item['uri']) == target.key) {
          content = item.cast<String, Object?>();
          break;
        }
      }
    }
    if (content == null) {
      throw FormatException('resources/read returned no contents for ${target.uri}');
    }
    final List<int> bytes;
    final text = content['text'] is String ? content['text'] as String : null;
    if (text != null) {
      bytes = utf8.encode(text);
    } else {
      try {
        bytes = base64.decode('${content['blob']}');
      } catch (_) {
        throw FormatException('resources/read returned an invalid base64 blob for ${target.uri}');
      }
    }
    final listed = target.listed;
    if (listed != null) {
      if (bytes.length != listed['size']) {
        throw McpSkillVerificationError(
          'size',
          target.uri,
          '${target.uri} is ${bytes.length} bytes; the skill entry lists ${listed['size']}',
        );
      }
      final digest = mcpSkillSha256(bytes);
      if (digest != listed['digest']) {
        throw McpSkillVerificationError(
          'digest',
          target.uri,
          '${target.uri} has digest $digest; the skill entry lists ${listed['digest']}',
        );
      }
    }
    if (!target.manifest) return (text: text, body: null, bytes: bytes);
    String markdown;
    if (text != null) {
      markdown = text;
    } else {
      try {
        markdown = utf8.decode(bytes);
      } catch (_) {
        throw McpSkillVerificationError(
          'frontmatter',
          target.uri,
          '${target.uri} is not valid UTF-8',
        );
      }
    }
    Map<String, Object?> frontmatter;
    String body;
    try {
      final parsed = parseMcpSkillMarkdown(markdown);
      frontmatter = parsed.frontmatter;
      body = parsed.body;
    } catch (e) {
      throw McpSkillVerificationError(
        'frontmatter',
        target.uri,
        'the frontmatter of ${target.uri} cannot be read: ${e is FrontmatterError ? e.message : e}',
      );
    }
    final differences = frontmatterDifferences(skill['frontmatter'], frontmatter);
    if (differences.isNotEmpty) {
      throw McpSkillVerificationError(
        'frontmatter',
        target.uri,
        'the frontmatter of ${target.uri} differs from the skill entry: ${differences.join('; ')}',
      );
    }
    return (text: markdown, body: body, bytes: bytes);
  }

  @override
  Future<List<Object?>> readDirectory(String uri, {AbortSignal? signal}) async {
    if (!directoryRead) {
      throw StateError(
        'Server does not declare directoryRead for $mcpSkillsExtension (required for $mcpResourcesDirectoryReadMethod)',
      );
    }
    return _pages(mcpResourcesDirectoryReadMethod, {'uri': uri}, 'resources', signal);
  }
}

// ── URIs (the SDK's ext/skills/uri.ts) ──

final _encodedInSegment = RegExp(r"[^\w!$&'()*+,.:;=@\[\]|~-]", unicode: true);

String _encodePathText(String text) =>
    text.replaceAllMapped(_encodedInSegment, (m) => Uri.encodeComponent(m.group(0)!));

/// The serialised form of [uri] without its fragment, or null if it does not parse.
String? _canonical(String uri) {
  try {
    final u = Uri.parse(uri);
    if (!u.hasScheme) return null;
    return u.toString();
  } catch (_) {
    return null;
  }
}

String? _skillRootUri(String skillMdUri) {
  final c = _canonical(skillMdUri);
  if (c == null || !c.endsWith('/SKILL.md')) return null;
  final root = c.substring(0, c.length - 9);
  return root.endsWith('/') ? null : root;
}

String _safeDecode(String segment) {
  try {
    return Uri.decodeComponent(segment);
  } catch (_) {
    return segment;
  }
}

String _lastSegmentOf(String rootUri) {
  final u = Uri.parse(rootUri);
  final path = u.path;
  return _safeDecode(
    path.isEmpty || path == '/' ? u.authority : path.substring(path.lastIndexOf('/') + 1),
  );
}

bool _isWithin(String rootUri, String uri) {
  final c = _canonical(uri);
  if (c == null || !c.startsWith('$rootUri/')) return false;
  return c.substring(rootUri.length + 1).split('/').every((segment) {
    final d = _safeDecode(segment);
    return d.isNotEmpty && d != '.' && d != '..' && !d.contains('/') && !d.contains('\u0000');
  });
}

String _keyOfEscapes(String run) {
  final key = StringBuffer();
  var at = 0;
  while (at < run.length) {
    final lead = int.parse(run.substring(at + 1, at + 3), radix: 16);
    final width = 3 * (lead >= 240 ? 4 : (lead >= 224 ? 3 : (lead >= 192 ? 2 : 1)));
    String? decoded;
    if (at + width <= run.length) {
      try {
        decoded = Uri.decodeComponent(run.substring(at, at + width));
      } catch (_) {}
    }
    if (decoded == null) {
      key.write('%25${run.substring(at + 1, at + 3)}');
      at += 3;
    } else {
      key.write(_encodePathText(decoded));
      at += width;
    }
  }
  return key.toString();
}

String _keyOfSegment(String segment) {
  final out = StringBuffer();
  var last = 0;
  for (final m in RegExp(r'(?:%[\dA-Fa-f]{2})+').allMatches(segment)) {
    out.write(_encodePathText(segment.substring(last, m.start)));
    out.write(_keyOfEscapes(m.group(0)!));
    last = m.end;
  }
  out.write(_encodePathText(segment.substring(last)));
  return out.toString();
}

/// The one spelling all ways of writing a file's URI below [rootUri] share; null if it does not
/// parse.
String? mcpSkillFileKey(String rootUri, String uri) {
  Uri u;
  try {
    u = Uri.parse(uri);
  } catch (_) {
    return null;
  }
  final c = u.removeFragment().toString();
  if (c.contains('?') || !c.startsWith('$rootUri/')) return c;
  return '$rootUri/${c.substring(rootUri.length + 1).split('/').map(_keyOfSegment).join('/')}';
}

({String uri, String root, String key, Map<String, Object?>? listed, bool manifest}) _resolveTarget(
  Map<String, Object?> skill,
  String? ref,
) {
  final skillUri = skill['uri'] as String;
  final root = _skillRootUri(skillUri);
  if (root == null) throw ArgumentError('$skillUri is not a SKILL.md URI');
  String uri;
  try {
    uri = Uri.parse('$root/').resolve(ref ?? 'SKILL.md').removeFragment().toString();
  } catch (_) {
    final given = ref ?? '';
    throw McpSkillVerificationError('unlisted', given, '$given is not a URI reference');
  }
  final key = mcpSkillFileKey(root, uri) ?? uri;
  final manifest = key == mcpSkillFileKey(root, skillUri);
  McpSkillVerificationError notInSkill() =>
      McpSkillVerificationError('unlisted', uri, '$uri is not a file of the skill $skillUri');
  final resources = skill['resources'];
  if (resources == 'dynamic') {
    if (!manifest && !_isWithin(root, key)) throw notInSkill();
    return (uri: uri, root: root, key: key, listed: null, manifest: manifest);
  }
  for (final r in resources as List) {
    final m = (r as Map).cast<String, Object?>();
    if (mcpSkillFileKey(root, m['uri'] as String) == key) {
      return (uri: m['uri'] as String, root: root, key: key, listed: m, manifest: manifest);
    }
  }
  throw notInSkill();
}

// ── entries (the SDK's SkillSchema and validateSkillEntry) ──

final _sdkSkillName = RegExp(r'^[\da-z]+(?:-[\da-z]+)*$');

int _countCharacters(String text) => text.runes.length;

List<String> _schemaProblems(Object? value) {
  if (value is! Map) return ['(entry): expected object'];
  final problems = <String>[];
  if (value['uri'] is! String) problems.add('uri: expected string');
  final fm = value['frontmatter'];
  if (fm is! Map) {
    problems.add('frontmatter: expected object');
  } else {
    if (fm['name'] is! String) problems.add('frontmatter.name: expected string');
    if (fm['description'] is! String) problems.add('frontmatter.description: expected string');
  }
  final res = value['resources'];
  if (res != 'dynamic') {
    if (res is! List) {
      problems.add('resources: expected array or "dynamic"');
    } else {
      for (var i = 0; i < res.length; i++) {
        final r = res[i];
        if (r is! Map || r['uri'] is! String || r['digest'] is! String || r['size'] is! int) {
          problems.add('resources.$i: expected { uri, digest, size }');
        } else if ((r['size'] as int) < 0) {
          problems.add('resources.$i.size: expected a non-negative integer');
        }
      }
    }
  }
  return problems;
}

List<String> _validateSkillEntry(Map<String, Object?> skill) {
  final problems = <String>[];
  final uri = skill['uri'] as String;
  final root = _skillRootUri(uri);
  if (root == null) {
    return ['uri "$uri" must be a URI ending in /SKILL.md inside a named directory'];
  }
  final fm = (skill['frontmatter'] as Map).cast<String, Object?>();
  final name = fm['name'] as String;
  final description = fm['description'] as String;
  if (name.isEmpty || name.length > 64 || !_sdkSkillName.hasMatch(name)) {
    problems.add(
      'frontmatter name "$name" must be 1-64 lowercase letters, digits and single hyphens',
    );
  } else if (_lastSegmentOf(root) != name) {
    problems.add(
      'frontmatter name "$name" must match the last path segment "${_lastSegmentOf(root)}"',
    );
  }
  if (description.isEmpty || _countCharacters(description) > 1024) {
    problems.add('frontmatter description must be 1-1024 characters');
  }
  final compatibility = fm['compatibility'];
  if (compatibility != null &&
      (compatibility is! String ||
          compatibility.isEmpty ||
          _countCharacters(compatibility) > 500)) {
    problems.add('frontmatter compatibility must be a string of 1-500 characters');
  }
  final metadata = fm['metadata'];
  if (fm.containsKey('metadata') &&
      (metadata is! Map || metadata.values.any((v) => v is! String))) {
    problems.add('frontmatter metadata must map strings to strings');
  }
  final resources = skill['resources'];
  if (resources != 'dynamic') {
    final self = _canonical(uri);
    final seen = <String>{};
    var hasSelf = false;
    for (final r in resources as List) {
      final ruri = (r as Map)['uri'] as String;
      final canonical = _canonical(ruri);
      if (canonical == null) {
        problems.add('resource "$ruri" is not a valid URI');
        continue;
      }
      if (RegExp(r'[#?]').hasMatch(canonical) || ruri.contains('#')) {
        problems.add('resource "$ruri" must not have a query or fragment');
        continue;
      }
      final key = mcpSkillFileKey(root, canonical) ?? canonical;
      if (!seen.add(key)) problems.add('resource "$ruri" is listed more than once');
      if (canonical == self) {
        hasSelf = true;
      } else if (!_isWithin(root, ruri)) {
        problems.add('resource "$ruri" is outside the skill directory $root');
      }
    }
    if (!hasSelf) problems.add('resources must include $uri');
  }
  return problems;
}

/// Schema and rule checks for one entry received from a server.
({Map<String, Object?>? skill, String? uri, List<String> problems}) checkMcpSkillEntry(
  Object? value,
) {
  final uri = value is Map && value['uri'] is String ? value['uri'] as String : null;
  final schema = _schemaProblems(value);
  if (schema.isNotEmpty) return (skill: null, uri: uri, problems: schema);
  final skill = (value as Map).cast<String, Object?>();
  return (skill: skill, uri: uri, problems: _validateSkillEntry(skill));
}

/// Splits listing entries into valid skills and refused entries; every copy of a repeated URI is
/// refused.
({List<Map<String, Object?>> skills, List<({int index, String? uri, String reason})> invalid})
partitionMcpSkillEntries(List<Object?> values) {
  final checked = values.map(checkMcpSkillEntry).toList();
  String? keyOf(({Map<String, Object?>? skill, String? uri, List<String> problems}) e) =>
      e.uri == null ? null : (_canonical(e.uri!) ?? e.uri);
  final counts = <String, int>{};
  for (final e in checked) {
    final k = keyOf(e);
    if (k != null) counts[k] = (counts[k] ?? 0) + 1;
  }
  final skills = <Map<String, Object?>>[];
  final invalid = <({int index, String? uri, String reason})>[];
  for (var i = 0; i < checked.length; i++) {
    final e = checked[i];
    final k = keyOf(e);
    final problems = k != null && (counts[k] ?? 0) > 1
        ? [...e.problems, 'the same uri is listed more than once']
        : e.problems;
    if (e.skill != null && problems.isEmpty) {
      skills.add(e.skill!);
    } else {
      invalid.add((index: i, uri: e.uri, reason: problems.join('; ')));
    }
  }
  return (skills: skills, invalid: invalid);
}

/// Field-level differences between an entry's frontmatter and the one parsed from its `SKILL.md`:
/// every key both ways, objects in any key order, arrays in order, numbers by value, no coercion.
List<String> frontmatterDifferences(Object? entry, Object? parsed, [String path = '']) {
  final label = path.isEmpty ? '(frontmatter)' : path;
  if (entry is List && parsed is List) {
    if (entry.length != parsed.length) {
      return ['$label: the entry has ${entry.length} items, SKILL.md has ${parsed.length}'];
    }
    return [
      for (var i = 0; i < entry.length; i++)
        ...frontmatterDifferences(entry[i], parsed[i], '$path[$i]'),
    ];
  }
  if (entry is Map && parsed is Map) {
    final keys = {...entry.keys.map((k) => '$k'), ...parsed.keys.map((k) => '$k')}.toList()..sort();
    return [
      for (final k in keys)
        ...frontmatterDifferences(entry[k], parsed[k], path.isEmpty ? k : '$path.$k'),
    ];
  }
  final same = entry is num && parsed is num ? entry == parsed : entry == parsed;
  String show(Object? v) => v == null ? 'nothing' : jsonEncode(v);
  return same ? const [] : ['$label: the entry has ${show(entry)}, SKILL.md has ${show(parsed)}'];
}

// ── the frontmatter reader (the SDK's ext/skills/frontmatter.ts) ──

class FrontmatterError implements Exception {
  FrontmatterError(String message, [this.line])
    : message = line == null ? message : 'line $line: $message';
  final String message;
  final int? line;
  @override
  String toString() => message;
}

const _maxDepth = 32;

/// Splits `SKILL.md` into its frontmatter YAML and markdown body.
({String yaml, String body}) splitMcpSkillFrontmatter(String markdown) {
  var text = markdown.replaceAll('\r\n', '\n');
  if (text.startsWith('\uFEFF')) text = text.substring(1);
  if (!text.startsWith('---\n')) throw FrontmatterError('SKILL.md must begin with a "---" line', 1);
  final rest = text.substring(4);
  final close = RegExp(r'^---[\t ]*$', multiLine: true).firstMatch(rest);
  if (close == null) throw FrontmatterError('frontmatter has no closing "---" line');
  var body = rest.substring(close.end);
  if (body.startsWith('\n')) body = body.substring(1);
  return (yaml: rest.substring(0, close.start), body: body);
}

/// Splits and parses `SKILL.md`.
({Map<String, Object?> frontmatter, String body}) parseMcpSkillMarkdown(String markdown) {
  final split = splitMcpSkillFrontmatter(markdown);
  return (frontmatter: parseFrontmatterYaml(split.yaml, 2), body: split.body);
}

class _Line {
  _Line(this.no, this.indent, this.text, this.raw);
  final int no;
  final int indent;
  final String text;
  final String raw;
}

/// Parses frontmatter YAML into a JSON object.
Map<String, Object?> parseFrontmatterYaml(String yaml, [int firstLine = 1]) {
  final raws = yaml.split('\n');
  if (raws.isNotEmpty && raws.last == '') raws.removeLast();
  final lines = [
    for (var i = 0; i < raws.length; i++)
      _Line(
        firstLine + i,
        RegExp(r'^ *').firstMatch(raws[i])!.group(0)!.length,
        _trimWhiteStart(raws[i]),
        raws[i],
      ),
  ];
  return _Parser(lines).parseDocument();
}

const _tabIndent = 'tabs cannot be used for indentation';
bool _isSkippable(_Line l) => l.text.isEmpty || l.text.startsWith('#');
bool _isTabIndented(_Line l) => l.indent < l.raw.length && l.raw[l.indent] == '\t';
bool _isSequenceItem(String text) => RegExp(r'^-(?:[\t ]|$)').hasMatch(text);

class _Parser {
  _Parser(this.lines);
  final List<_Line> lines;
  var index = 0;

  Map<String, Object?> parseDocument() {
    final first = peek();
    if (first == null) return {};
    if (first.text.startsWith('\uFEFF')) {
      throw FrontmatterError('a byte order mark inside the frontmatter is not supported', first.no);
    }
    if (_isSequenceItem(first.text) || _matchKey(first.text, first.no) == null) {
      throw FrontmatterError('frontmatter must be a mapping of keys to values', first.no);
    }
    final map = parseMapping(first.indent, 0);
    final extra = peek();
    if (extra != null) throw FrontmatterError('unexpected content', extra.no);
    return map;
  }

  _Line? peek() {
    while (index < lines.length && _isSkippable(lines[index])) {
      index++;
    }
    if (index >= lines.length) return null;
    final line = lines[index];
    if (_isTabIndented(line)) throw FrontmatterError(_tabIndent, line.no);
    return line;
  }

  Map<String, Object?> parseMapping(int indent, int depth) {
    _assertDepth(depth, index < lines.length ? lines[index].no : null);
    final map = <String, Object?>{};
    for (var line = peek(); line != null && line.indent >= indent; line = peek()) {
      if (line.indent > indent) throw FrontmatterError('unexpected indentation', line.no);
      if (_isSequenceItem(line.text)) break;
      final match = _matchKey(line.text, line.no);
      if (match == null) throw FrontmatterError('expected "key: value"', line.no);
      if (map.containsKey(match.key)) {
        throw FrontmatterError('duplicate key "${match.key}"', line.no);
      }
      index++;
      map[match.key] = parseValue(match.rest, line, indent, depth + 1, true);
    }
    return map;
  }

  List<Object?> parseSequence(int indent, int depth) {
    _assertDepth(depth, index < lines.length ? lines[index].no : null);
    final items = <Object?>[];
    for (var line = peek(); line != null && line.indent >= indent; line = peek()) {
      if (line.indent > indent) throw FrontmatterError('unexpected indentation', line.no);
      if (!_isSequenceItem(line.text)) break;
      final after = line.text.substring(1);
      final rest = _trimWhiteStart(after);
      final column = line.indent + 1 + (after.length - rest.length);
      if (rest.isNotEmpty &&
          !rest.startsWith('#') &&
          (_isSequenceItem(rest) || _matchKey(rest, line.no) != null)) {
        if (RegExp(r'^ *\t').hasMatch(after)) throw FrontmatterError(_tabIndent, line.no);
        lines[index] = _Line(line.no, column, rest, line.raw);
        items.add(
          _isSequenceItem(rest)
              ? parseSequence(column, depth + 1)
              : parseMapping(column, depth + 1),
        );
        continue;
      }
      index++;
      items.add(parseValue(rest, line, indent, depth + 1, false));
    }
    return items;
  }

  Object? parseValue(
    String rest,
    _Line line,
    int parentIndent,
    int depth,
    bool allowCompactSequence,
  ) {
    if (rest.isEmpty || rest.startsWith('#')) {
      final next = peek();
      if (next != null && next.indent > parentIndent) return parseIndented(parentIndent, depth);
      if (allowCompactSequence &&
          next != null &&
          next.indent == parentIndent &&
          _isSequenceItem(next.text)) {
        return parseSequence(parentIndent, depth);
      }
      return null;
    }
    final first = rest[0];
    if (first == '|' || first == '>') return parseBlockScalar(rest, line, parentIndent);
    if (first == '"' || first == "'") {
      final q = _readQuoted(rest, 0, line.no);
      _expectOnlyComment(rest.substring(q.end), line.no);
      return q.value;
    }
    if (first == '[' || first == '{') {
      final f = _readFlow(rest, 0, line.no, depth);
      _expectOnlyComment(rest.substring(f.end), line.no);
      return f.value;
    }
    if ('&*!'.contains(first)) {
      throw FrontmatterError('anchors, aliases and tags are not supported', line.no);
    }
    if ('%@`,]}'.contains(first)) {
      throw FrontmatterError('"$first" cannot start a plain value; quote it', line.no);
    }
    if (_isSequenceItem(rest) || RegExp(r'^\?(?:[\t ]|$)').hasMatch(rest)) {
      throw FrontmatterError('a nested collection must start on its own line', line.no);
    }
    return parsePlain(rest, line, parentIndent);
  }

  Object? parseIndented(int parentIndent, int depth) {
    final line = peek()!;
    if (_isSequenceItem(line.text)) return parseSequence(line.indent, depth);
    if (_matchKey(line.text, line.no) != null) return parseMapping(line.indent, depth);
    index++;
    return parseValue(line.text, line, parentIndent, depth, false);
  }

  Object? parsePlain(String first, _Line line, int parentIndent) {
    var value = _stripComment(first);
    _assertPlain(value, line.no);
    var commented = _comment.hasMatch(first);
    var blanks = 0;
    while (index < lines.length) {
      final next = lines[index];
      if (next.text.isEmpty) {
        blanks++;
        index++;
        continue;
      }
      if (next.indent <= parentIndent || next.text.startsWith('#')) break;
      if (_isTabIndented(next)) throw FrontmatterError(_tabIndent, next.no);
      if (commented) {
        throw FrontmatterError(
          'a comment ends a plain value; quote a value that continues past it',
          next.no,
        );
      }
      final part = _stripComment(next.text);
      _assertPlain(part, next.no);
      commented = _comment.hasMatch(next.text);
      value += blanks > 0 ? '\n' * blanks : ' ';
      value += part;
      blanks = 0;
      index++;
    }
    return _resolvePlain(value, line.no);
  }

  String parseBlockScalar(String header, _Line line, int parentIndent) {
    final match = RegExp(r'^([>|])([+-]?)(?:[\t ]+#.*)?[\t ]*$').firstMatch(header);
    if (match == null) {
      throw FrontmatterError(
        RegExp(r'^[>|][+-]?\d|^[>|]\d').hasMatch(header)
            ? 'block scalar indentation indicators are not supported'
            : 'invalid block scalar header',
        line.no,
      );
    }
    final contents = <String>[];
    var contentIndent = -1;
    var leadingWidth = 0;
    while (index < lines.length) {
      final next = lines[index];
      final spacesOnly = next.indent == next.raw.length;
      if (contentIndent == -1 && !spacesOnly && next.indent > parentIndent) {
        contentIndent = next.indent;
        if (leadingWidth > contentIndent) {
          throw FrontmatterError(
            'a leading blank line is indented more than the block scalar content',
            next.no,
          );
        }
      }
      if (contentIndent != -1 && next.indent >= contentIndent) {
        contents.add(next.raw.substring(contentIndent));
      } else if (spacesOnly) {
        if (contentIndent == -1 && next.indent > leadingWidth) leadingWidth = next.indent;
        contents.add('');
      } else if (_isTabIndented(next)) {
        throw FrontmatterError(_tabIndent, next.no);
      } else {
        break;
      }
      index++;
    }
    return _foldBlock(contents, match.group(1) == '>', match.group(2) ?? '');
  }
}

void _assertDepth(int depth, int? line) {
  if (depth > _maxDepth) {
    throw FrontmatterError('nesting deeper than $_maxDepth levels is not supported', line);
  }
}

({String key, String rest})? _matchKey(String text, int no) {
  if (text.isEmpty) return null;
  final first = text[0];
  if (first == '"' || first == "'") {
    final q = _readQuoted(text, 0, no);
    final after = text.substring(q.end);
    if (after == ':' || RegExp(r'^:[\t ]').hasMatch(after)) {
      return (key: _checkKey(q.value, no), rest: _trimWhiteStart(after.substring(1)));
    }
    return null;
  }
  if (first == '?') throw FrontmatterError('complex keys ("?") are not supported', no);
  if ('[]{}&*!|>%@`#,'.contains(first)) return null;
  for (var i = 0; i < text.length; i++) {
    final c = text[i];
    final prev = i > 0 ? text[i - 1] : '';
    if (c == '#' && (prev == ' ' || prev == '\t')) return null;
    if (c == ':') {
      final next = i + 1 < text.length ? text[i + 1] : null;
      if (next == null || next == ' ' || next == '\t') {
        final key = _trimWhiteEnd(text.substring(0, i));
        if (key.isEmpty) return null;
        return (key: _resolveKey(key, no), rest: _trimWhiteStart(text.substring(i + 1)));
      }
    }
  }
  return null;
}

String _checkKey(String key, int no) {
  if (key == '__proto__') throw FrontmatterError('the key "__proto__" is not supported', no);
  return key;
}

String _resolveKey(String raw, int no) {
  if (_resolvePlain(raw, no) is! String) {
    throw FrontmatterError('key "$raw" must be a string; quote it', no);
  }
  return _checkKey(raw, no);
}

void _assertPlain(String text, int no) {
  if (RegExp(r':(?:[\t ]|$)').hasMatch(text)) {
    throw FrontmatterError('a plain value cannot contain ": "; quote the value', no);
  }
}

final _comment = RegExp(r'[\t ]#');

String _stripComment(String text) {
  final m = _comment.firstMatch(text);
  return _trimWhiteEnd(m == null ? text : text.substring(0, m.start));
}

void _expectOnlyComment(String after, int no) {
  if (_trimWhiteStart(after).isEmpty || RegExp(r'^[\t ]+#').hasMatch(after)) return;
  throw FrontmatterError('unexpected text after the value', no);
}

String _trimWhiteStart(String text) => text.substring(_skipSpaces(text, 0));

String _trimWhiteEnd(String text) {
  var end = text.length;
  while (end > 0 && (text[end - 1] == ' ' || text[end - 1] == '\t')) {
    end--;
  }
  return text.substring(0, end);
}

int _skipSpaces(String text, int i) {
  var p = i;
  while (p < text.length && (text[p] == ' ' || text[p] == '\t')) {
    p++;
  }
  return p;
}

Object? _resolvePlain(String text, int no) {
  if (text.isEmpty || RegExp(r'^(?:~|null|Null|NULL)$').hasMatch(text)) return null;
  if (RegExp(r'^(?:true|True|TRUE)$').hasMatch(text)) return true;
  if (RegExp(r'^(?:false|False|FALSE)$').hasMatch(text)) return false;
  num? number;
  if (RegExp(r'^[+-]?\d+$').hasMatch(text)) {
    number = num.parse(text);
  } else if (RegExp(r'^[+-]?(?:\.\d+|\d+(?:\.\d*)?)(?:[Ee][+-]?\d+)?$').hasMatch(text)) {
    number = double.parse(text.endsWith('.') ? '${text}0' : text);
  } else if (RegExp(r'^0o[0-7]+$').hasMatch(text)) {
    number = int.parse(text.substring(2), radix: 8);
  } else if (RegExp(r'^0x[\dA-Fa-f]+$').hasMatch(text)) {
    number = int.parse(text.substring(2), radix: 16);
  } else if (RegExp(r'^(?:[+-]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$').hasMatch(text)) {
    number = double.nan;
  }
  if (number == null) return text;
  if (!number.isFinite) {
    throw FrontmatterError('"$text" cannot be represented in JSON; quote it', no);
  }
  // A whole number is the same value however it was written (JSON has one number type).
  if (number is double && number == number.truncateToDouble() && number.abs() < 9007199254740992) {
    return number.toInt();
  }
  return number;
}

const _simpleEscapes = {
  '0': '\u0000',
  'a': '\u0007',
  'b': '\b',
  't': '\t',
  '\t': '\t',
  'n': '\n',
  'v': '\u000B',
  'f': '\f',
  'r': '\r',
  'e': '\u001B',
  ' ': ' ',
  '"': '"',
  '/': '/',
  '\\': '\\',
  'N': '\u0085',
  '_': '\u00A0',
  'L': '\u2028',
  'P': '\u2029',
};
const _hexEscapeWidth = {'x': 2, 'u': 4, 'U': 8};
const _unclosedQuote =
    'a quoted value must close on the same line (multi-line quoted values are not supported)';

({String value, int end}) _readQuoted(String text, int start, int no) {
  final quote = text[start];
  final value = StringBuffer();
  var i = start + 1;
  while (i < text.length) {
    final c = text[i];
    if (quote == "'") {
      if (c == "'") {
        if (i + 1 < text.length && text[i + 1] == "'") {
          value.write("'");
          i += 2;
          continue;
        }
        return (value: value.toString(), end: i + 1);
      }
      value.write(c);
      i++;
      continue;
    }
    if (c == '"') return (value: value.toString(), end: i + 1);
    if (c == '\\') {
      if (i + 1 >= text.length) throw FrontmatterError(_unclosedQuote, no);
      final code = text[i + 1];
      final simple = _simpleEscapes[code];
      if (simple != null) {
        value.write(simple);
        i += 2;
        continue;
      }
      final width = _hexEscapeWidth[code];
      if (width == null) throw FrontmatterError('unknown escape "\\$code"', no);
      final hex = text.substring(i + 2, (i + 2 + width).clamp(0, text.length));
      if (hex.length != width ||
          !RegExp(r'^[\dA-Fa-f]+$').hasMatch(hex) ||
          int.parse(hex, radix: 16) > 0x10FFFF) {
        throw FrontmatterError('invalid escape "\\$code$hex"', no);
      }
      value.writeCharCode(int.parse(hex, radix: 16));
      i += 2 + width;
      continue;
    }
    value.write(c);
    i++;
  }
  throw FrontmatterError(_unclosedQuote, no);
}

const _unclosedFlow = 'a flow collection must close on the same line';
const _flowSeparators = ' \t,[]{}';

({Object? value, int end}) _readFlow(String text, int start, int no, int depth) {
  _assertDepth(depth, no);
  final open = text[start];
  final close = open == '[' ? ']' : '}';
  final list = <Object?>[];
  final map = <String, Object?>{};
  var i = _skipSpaces(text, start + 1);
  if (i < text.length && text[i] == close) return (value: open == '[' ? list : map, end: i + 1);
  for (;;) {
    if (open == '[') {
      final item = _readFlowValue(text, i, no, depth);
      list.add(item.value);
      i = _skipSpaces(text, item.end);
    } else {
      final key = _readFlowKey(text, i, no);
      final item = _readFlowValue(text, key.end + 1, no, depth);
      if (map.containsKey(key.key)) throw FrontmatterError('duplicate key "${key.key}"', no);
      map[key.key] = item.value;
      i = _skipSpaces(text, item.end);
    }
    if (i >= text.length) throw FrontmatterError(_unclosedFlow, no);
    final c = text[i];
    if (c == ',') {
      i = _skipSpaces(text, i + 1);
      if (i < text.length && text[i] == close) {
        return (value: open == '[' ? list : map, end: i + 1);
      }
      continue;
    }
    if (c == close) return (value: open == '[' ? list : map, end: i + 1);
    throw FrontmatterError('unexpected "$c" in a flow collection', no);
  }
}

({String key, int end}) _readFlowKey(String text, int start, int no) {
  final i = _skipSpaces(text, start);
  if (i >= text.length) throw FrontmatterError(_unclosedFlow, no);
  final c = text[i];
  if (c == '"' || c == "'") {
    final q = _readQuoted(text, i, no);
    final colon = _skipSpaces(text, q.end);
    if (colon >= text.length || text[colon] != ':') {
      throw FrontmatterError('expected ": " after a key in a flow mapping', no);
    }
    return (key: _checkKey(q.value, no), end: colon);
  }
  if (c == '[' || c == '{') {
    throw FrontmatterError('complex keys (flow collections as keys) are not supported', no);
  }
  _assertFlowPlainStart(text, i, no);
  final end = _scanFlowPlain(text, i);
  final raw = _trimWhiteEnd(text.substring(i, end));
  final after = end + 1 < text.length ? text[end + 1] : null;
  if (raw.isEmpty || end >= text.length || text[end] != ':' || (after != ' ' && after != '\t')) {
    throw FrontmatterError('expected "key: value" in a flow mapping', no);
  }
  return (key: _resolveKey(raw, no), end: end);
}

void _assertFlowPlainStart(String text, int i, int no) {
  final c = text[i];
  final next = i + 1 < text.length ? text[i + 1] : ' ';
  if ('&*!'.contains(c)) throw FrontmatterError('anchors, aliases and tags are not supported', no);
  if ('|>%@`#'.contains(c) || ('-?:'.contains(c) && _flowSeparators.contains(next))) {
    throw FrontmatterError('"$c" cannot start a plain value in a flow collection; quote it', no);
  }
}

int _scanFlowPlain(String text, int i) {
  var end = i;
  while (end < text.length) {
    final c = text[end];
    if (',[]{}'.contains(c)) break;
    if (c == '#' && end > 0 && (text[end - 1] == ' ' || text[end - 1] == '\t')) break;
    final next = end + 1 < text.length ? text[end + 1] : ' ';
    if (c == ':' && _flowSeparators.contains(next)) break;
    end++;
  }
  return end;
}

({Object? value, int end}) _readFlowValue(String text, int start, int no, int depth) {
  final i = _skipSpaces(text, start);
  if (i >= text.length) throw FrontmatterError(_unclosedFlow, no);
  final c = text[i];
  if (c == '[' || c == '{') return _readFlow(text, i, no, depth + 1);
  if (c == '"' || c == "'") {
    final q = _readQuoted(text, i, no);
    return (value: q.value, end: q.end);
  }
  _assertFlowPlainStart(text, i, no);
  final end = _scanFlowPlain(text, i);
  if (end < text.length && text[end] == ':') {
    throw FrontmatterError(
      'mappings inside flow collections are not supported; quote the value',
      no,
    );
  }
  final raw = _trimWhiteEnd(text.substring(i, end));
  if (raw.isEmpty) throw FrontmatterError('empty value in a flow collection', no);
  return (value: _resolvePlain(raw, no), end: end);
}

String _foldBlock(List<String> contents, bool folded, String chomping) {
  final result = StringBuffer();
  var emptyLines = 0;
  var didReadContent = false;
  var atMoreIndented = false;
  for (final content in contents) {
    if (content.isEmpty) {
      emptyLines++;
      continue;
    }
    if (folded) {
      if (content.startsWith(' ') || content.startsWith('\t')) {
        atMoreIndented = true;
        result.write('\n' * (didReadContent ? 1 + emptyLines : emptyLines));
      } else if (atMoreIndented) {
        atMoreIndented = false;
        result.write('\n' * (emptyLines + 1));
      } else if (emptyLines == 0) {
        if (didReadContent) result.write(' ');
      } else {
        result.write('\n' * emptyLines);
      }
    } else {
      result.write('\n' * (didReadContent ? 1 + emptyLines : emptyLines));
    }
    result.write(content);
    didReadContent = true;
    emptyLines = 0;
  }
  if (chomping == '+') {
    result.write('\n' * (didReadContent ? 1 + emptyLines : emptyLines));
  } else if (chomping == '' && didReadContent) {
    result.write('\n');
  }
  return result.toString();
}
