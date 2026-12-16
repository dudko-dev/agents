// Web search's screens as the app draws them: Settings → Web search (`ui/Settings.tsx`'
// `SearchSection`), the results under a `web_search` step (the React package's `ToolCallRow`,
// `awr-search`, over agent-web-ui's `webSearchOf`) and the notice of a search that did not run
// (`ChatScreen`'s `SearchFailed`). English as the app's `en.ts` / the package's English labels.

import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:material_ui/material_ui.dart';

import '../settings/controls.dart';
import '../settings/look.dart';
import 'controls.dart';
import 'search.dart';
import 'i18n.dart';

/// One result as the chat shows it (`WebSearchResultView`).
typedef WebSearchResult = ({String title, String url, String host, String snippet, String? date});

/// A `web_search` result as the chat shows it (`WebSearchView`).
typedef WebSearchView = ({
  String query,
  List<WebSearchResult> results,
  int filtered,
  bool truncated,
});

String _text(Object? v, int max) {
  if (v is! String) return '';
  final s = v.replaceAll(RegExp(r'\s+'), ' ').trim();
  return s.length > max ? s.substring(0, max) : s;
}

/// The core's `web_search` result, or null when [output] is not one (`webSearchOf`). Titles and
/// snippets are third-party text, shown as text; a result whose URL is not http(s) is dropped, so
/// a link is never anything else.
WebSearchView? webSearchOf(Object? output) {
  var value = output;
  if (value is String) {
    value = jsonDecodeOrNull(value);
  }
  if (value is! Map) return null;
  final query = value['query'];
  final list = value['results'];
  if (query is! String || list is! List) return null;
  final results = <WebSearchResult>[];
  for (final r in list.take(10)) {
    if (r is! Map || r['url'] is! String) continue;
    final url = Uri.tryParse(r['url'] as String);
    if (url == null || (url.scheme != 'https' && url.scheme != 'http') || url.host.isEmpty) {
      continue;
    }
    final title = _text(r['title'], 200);
    final date = _text(r['date'], 40);
    final host = url.hasPort ? '${url.host}:${url.port}' : url.host;
    results.add((
      title: title.isEmpty ? host : title,
      url: url.toString(),
      host: host,
      snippet: _text(r['snippet'], 400),
      date: date.isEmpty ? null : date,
    ));
  }
  final filtered = value['filtered'];
  return (
    query: _text(query, 300),
    results: results,
    filtered: filtered is num && filtered > 0 ? filtered.toInt() : 0,
    truncated: value['truncated'] == true,
  );
}

/// [text] as JSON, or null.
Object? jsonDecodeOrNull(String text) {
  try {
    return jsonDecode(text);
  } on FormatException {
    return null;
  }
}

/// `.awr-search`: the query, the results (title as a link, host · date, the snippet), the notes.
class SearchResultsView extends StatelessWidget {
  const SearchResultsView({super.key, required this.search, required this.onOpen});
  final WebSearchView search;
  final void Function(String url) onOpen;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final small = look.text(size: 13, color: look.muted);
    final notes = [
      if (search.filtered > 0) tr('fl.search.filtered', {'count': search.filtered}),
      if (search.truncated) tr('fl.search.truncated'),
    ];
    return Padding(
      key: const ValueKey('search-results'),
      padding: const EdgeInsetsDirectional.only(start: 20, top: 4, bottom: 4),
      child: Gapped(
        gap: 6,
        children: [
          Text.rich(
            TextSpan(
              children: [
                WidgetSpan(
                  alignment: PlaceholderAlignment.middle,
                  child: Icon(Icons.public, size: 12, color: look.muted),
                ),
                TextSpan(text: ' ${tr('fl.search.query', {'query': search.query})}'),
              ],
            ),
            style: small,
          ),
          if (search.results.isEmpty)
            Text(tr('fl.search.none'), style: small)
          else
            for (final (i, r) in search.results.indexed)
              Gapped(
                gap: 2,
                children: [
                  Text.rich(
                    TextSpan(
                      children: [
                        TextSpan(text: '${i + 1}. ', style: small),
                        WidgetSpan(
                          alignment: PlaceholderAlignment.baseline,
                          baseline: TextBaseline.alphabetic,
                          child: Semantics(
                            link: true,
                            child: GestureDetector(
                              key: ValueKey('search-link-$i'),
                              onTap: () => onOpen(r.url),
                              child: MouseRegion(
                                cursor: SystemMouseCursors.click,
                                child: Text(
                                  r.title,
                                  style: look.text(size: 14, color: look.accent),
                                ),
                              ),
                            ),
                          ),
                        ),
                        TextSpan(
                          text: ' ${r.host}${r.date != null ? ' · ${r.date}' : ''}',
                          style: small,
                        ),
                      ],
                    ),
                  ),
                  if (r.snippet.isNotEmpty) Text(r.snippet, style: small),
                ],
              ),
          if (notes.isNotEmpty) Text(notes.join(' · '), style: small),
        ],
      ),
    );
  }
}

/// `SearchFailed`: each search of the answer that did not run - which model of which provider,
/// why - and the way to Settings → Web search.
class SearchFailedNotice extends StatelessWidget {
  const SearchFailedNotice({
    super.key,
    required this.failures,
    required this.nameOf,
    required this.onSettings,
  });
  final List<SearchFailure> failures;
  final String Function(String provider) nameOf;
  final VoidCallback onSettings;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Semantics(
      liveRegion: true,
      child: Gapped(
        key: const ValueKey('search-failed'),
        gap: 8,
        children: [
          for (final f in failures)
            AppNote(
              tr('search.failed', {
                'model': '${f.model} · ${nameOf(f.provider)}',
                'reason': searchReasonText(f),
              }),
            ),
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: AppButton(
              key: const ValueKey('search-settings'),
              label: tr('search.action'),
              onPressed: onSettings,
            ),
          ),
          SizedBox(height: look.radiusSm / 2),
        ],
      ),
    );
  }
}

/// Settings → Web search: "Search the web" (off until turned on), which connected provider
/// searches and with which of its models, what a search sends to whom, and what it costs.
class SearchSection extends StatelessWidget {
  const SearchSection({
    super.key,
    required this.connected,
    required this.enabled,
    required this.onEnabled,
    required this.provider,
    required this.onProvider,
    required this.listing,
    required this.model,
    required this.onModel,
    required this.nameOf,
  });
  final List<String> connected;
  final bool enabled;
  final ValueChanged<bool> onEnabled;

  /// The provider that searches - or would, once it is on.
  final String? provider;
  final ValueChanged<String> onProvider;

  /// That provider's listing (null: not read yet).
  final List<ModelInfo>? listing;

  /// The person's search model of that provider ('' : the app's pick).
  final String model;
  final ValueChanged<String> onModel;
  final String Function(String provider) nameOf;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final able = connected.where(canSearch).toList();
    final p = provider;
    final listed = listing ?? const <ModelInfo>[];
    final pick = p == null ? null : pickSearchModel(p, listed, model.isEmpty ? null : model);
    final auto = p == null ? null : pickSearchModel(p, listed);
    final candidates = p == null ? const <ModelInfo>[] : searchModels(p, listed);
    final name = p == null ? '' : nameOf(p);
    final cost = p == null ? null : searchCost[p];
    Widget label(String text) =>
        Text(text, style: look.text(weight: const FontWeight(550)).copyWith(height: 1.55));
    return KeyedSubtree(
      key: const ValueKey('search'),
      child: AppSection(
        title: tr('search.title'),
        children: [
          Lead(tr('search.lead'), size: 16),
          Gapped(
            gap: 12,
            children: [
              ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 44),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(tr('search.on'), style: look.text(weight: const FontWeight(650))),
                    ),
                    const SizedBox(width: 12),
                    AppSwitch(
                      key: const ValueKey('search-on'),
                      value: enabled,
                      onChanged: onEnabled,
                      semanticLabel: tr('search.on'),
                    ),
                  ],
                ),
              ),
              if (enabled && able.length > 1)
                Gapped(
                  gap: 6,
                  children: [
                    label(tr('chat.provider')),
                    SelectBox<String>(
                      key: const ValueKey('search-provider'),
                      app: true,
                      value: p ?? '',
                      semanticLabel: tr('chat.provider'),
                      options: [for (final id in able) SelectOption(id, nameOf(id))],
                      onChanged: (v) => onProvider(v),
                    ),
                  ],
                ),
              if (enabled && p != null && pick != null && auto != null)
                Gapped(
                  gap: 6,
                  children: [
                    label(tr('search.model')),
                    SelectBox<String>(
                      key: const ValueKey('search-model'),
                      app: true,
                      value: pick.chosen ? pick.model.id : '',
                      semanticLabel: tr('search.model'),
                      options: [
                        SelectOption('', tr('img.auto', {'model': auto.model.label})),
                        for (final m in candidates)
                          SelectOption(m.id, m.label == m.id ? m.id : '${m.label} · ${m.id}'),
                      ],
                      onChanged: (v) => onModel(v),
                    ),
                  ],
                ),
              if (enabled && p != null && listing != null && pick == null)
                AppNote(tr('search.noModel', {'provider': name})),
              if (p != null)
                AppNote(
                  key: const ValueKey('search-sends'),
                  tr('search.sends', {'provider': name}),
                ),
              if (cost != null)
                Text(
                  '$cost $searchTokensNote',
                  key: const ValueKey('search-cost'),
                  style: look.text(size: 14, color: look.muted).copyWith(height: 1.55),
                ),
            ],
          ),
        ],
      ),
    );
  }
}
