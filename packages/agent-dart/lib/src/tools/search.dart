// Tool search for large catalogues (`tools/search.ts`). Several MCP servers easily add up to
// hundreds of tools - sending every schema on every call wastes the context window (and OpenAI
// rejects more than 128 tools outright). In 'search' mode the executor starts each step with a
// handful of tools and a `find_tools` meta-tool that activates more on demand.

import 'tool.dart';

class ToolCatalogEntryOf {
  const ToolCatalogEntryOf({
    required this.name,
    required this.description,
    this.server,
    this.readOnly = false,
  });
  final String name;
  final String description;

  /// The MCP server a tool came from ("server__tool" prefix), when known.
  final String? server;
  final bool readOnly;
}

const findToolsName = 'find_tools';

/// Catalogue entries from a ToolSet ("server__tool" names yield a server).
List<ToolCatalogEntryOf> toolCatalogOf(ToolSet tools) => [
  for (final e in tools.entries)
    () {
      final sep = e.key.indexOf('__');
      return ToolCatalogEntryOf(
        name: e.key,
        description: e.value.description ?? '',
        server: sep > 0 ? e.key.substring(0, sep) : null,
        readOnly: e.value.readOnly,
      );
    }(),
];

final _camel = RegExp(r'([a-z0-9])([A-Z])');
final _split = RegExp(r'[^a-z0-9]+');

/// Lowercased word tokens; snake_case, kebab-case and camelCase are split.
List<String> tokenize(String s) => s
    .replaceAllMapped(_camel, (m) => '${m[1]} ${m[2]}')
    .toLowerCase()
    .split(_split)
    .where((w) => w.isNotEmpty)
    .toList();

bool _hits(String term, List<String> words) => words.any(
  (w) =>
      w == term ||
      (term.length >= 3 && (w.startsWith(term) || (term.startsWith(w) && w.length >= 3))),
);

/// Rank catalogue entries against a keyword query: each query term scores 3 for a name hit, 2
/// for a server hit and 1 for a description hit (prefix matching for terms of 3+ chars). Ties
/// keep catalogue order; zero scores are dropped. Pure and deterministic.
List<ToolCatalogEntryOf> searchTools(
  List<ToolCatalogEntryOf> catalog,
  String query, {
  String? server,
  int? limit,
  Set<String>? exclude,
}) {
  final terms = tokenize(query).toSet().toList();
  final cap = (limit ?? 8).clamp(1, 20);
  final only = server?.toLowerCase();
  final scored = <({ToolCatalogEntryOf entry, int score, int index})>[];
  for (var index = 0; index < catalog.length; index += 1) {
    final entry = catalog[index];
    if (exclude?.contains(entry.name) == true) continue;
    if (only != null && entry.server?.toLowerCase() != only) continue;
    final nameWords = tokenize(
      entry.server != null ? entry.name.substring(entry.server!.length + 2) : entry.name,
    );
    final serverWords = tokenize(entry.server ?? '');
    final descWords = tokenize(entry.description);
    var score = 0;
    for (final term in terms) {
      if (_hits(term, nameWords)) score += 3;
      if (_hits(term, serverWords)) score += 2;
      if (_hits(term, descWords)) score += 1;
    }
    // A server filter with an empty query lists that server's tools.
    if (terms.isEmpty && only != null) score = 1;
    if (score > 0) scored.add((entry: entry, score: score, index: index));
  }
  scored.sort((a, b) => b.score != a.score ? b.score - a.score : a.index - b.index);
  return [for (final s in scored.take(cap)) s.entry];
}

/// The planner's view of a large catalogue: grouped by server, short descriptions, within a
/// character budget.
String renderSearchCatalog(List<ToolCatalogEntryOf> catalog, [int budget = 12000]) {
  if (catalog.isEmpty) return '(no tools)';
  final groups = <String, List<ToolCatalogEntryOf>>{};
  for (final e in catalog) {
    (groups[e.server ?? '(host)'] ??= []).add(e);
  }
  final lines = <String>[];
  var used = 0;
  var shown = 0;
  outer:
  for (final g in groups.entries) {
    final head = '[${g.key}] ${g.value.length} tool(s)';
    if (used + head.length > budget) break;
    lines.add(head);
    used += head.length + 1;
    for (final e in g.value) {
      final flat = e.description.replaceAll(RegExp(r'\s+'), ' ').trim();
      final desc = flat.length > 60 ? flat.substring(0, 60) : flat;
      final line = '- ${e.name}${desc.isNotEmpty ? ': $desc' : ''}';
      if (used + line.length > budget) continue outer;
      lines.add(line);
      used += line.length + 1;
      shown += 1;
    }
  }
  final rest = catalog.length - shown;
  if (rest > 0) {
    lines.add('… $rest more tool(s) — the executor can find them with $findToolsName');
  }
  return lines.join('\n');
}

/// The `find_tools` meta-tool. [onFound] receives the matched names so the caller can activate
/// them (the next round's active tools / catalogue).
AgentTool createFindToolsTool(
  List<ToolCatalogEntryOf> Function() catalog,
  void Function(String query, List<String> names) onFound, [
  String? Function(String name)? hintOf,
]) => AgentTool(
  description:
      'Search the full tool catalogue by keywords and make the matching tools callable from the next step on. '
      'Use it whenever the tool you need is not in your current tool list.',
  inputSchema: const {
    'type': 'object',
    'properties': {
      'query': {'type': 'string', 'description': 'Keywords: what the tool should do'},
      'server': {'type': 'string', 'description': 'Optional: only tools of this MCP server'},
      'limit': {'type': 'number', 'description': 'Max results (default 8, max 20)'},
    },
    'required': ['query'],
    'additionalProperties': false,
  },
  readOnly: true,
  promptHint: '{ query: string, server?: string, limit?: number }',
  // As the browser core's `jsonSchema()` input: read as given.
  rawInput: true,
  execute: (input, _) {
    final args = input is Map ? input : const {};
    final query = args['query'] is String ? args['query'] as String : '';
    final server = args['server'] is String ? args['server'] as String : null;
    final limit = args['limit'] is num ? (args['limit'] as num).floor() : null;
    final found = searchTools(catalog(), query, server: server, limit: limit);
    onFound(query, [for (final f in found) f.name]);
    return {
      'tools': [
        for (final f in found)
          {
            'name': f.name,
            'description': f.description,
            'server': ?f.server,
            'readOnly': f.readOnly,
            'args': ?hintOf?.call(f.name),
          },
      ],
      'note': found.isNotEmpty
          ? 'These tools are now callable.'
          : 'No tool matched; try other keywords or a server name.',
    };
  },
);
