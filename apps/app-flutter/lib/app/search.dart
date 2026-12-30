// Web search as the app has it (Settings → Web search; `apps/app/src/models/search.ts`,
// `agent/search.ts`, `providers/search/*`, each provider's `search`): OFF until the person turns
// it on. Google searches through the core's own provider (Gemini grounding, a separate call with
// the query only), every other provider through an ENGINE: one request to that provider's own
// server-side search, the query and a fixed instruction - nothing of the conversation - with THAT
// provider's key, read from the vault at the call, in a header only, to THAT provider's host
// (the core's guarded fetch: POST only, no redirect, bounded). What comes back goes to the core,
// which cleans, caps and marks it untrusted. A failed search is reported for the chat to say and
// thrown in English for the model, never with the key or the provider's text.

import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'i18n.dart';

/// Why a web search did not run (`SearchFailureKind`).
enum SearchFailureKind { quota, notOffered, refused, noBalance, disabled, failed, network }

/// A search that did not run: whose, with which model, why.
class SearchFailure {
  const SearchFailure({
    required this.provider,
    required this.model,
    required this.kind,
    this.status,
  });
  final String provider;
  final String model;
  final SearchFailureKind kind;
  final int? status;
}

/// A failed call as the app reads it (`FailedCall`): the status and the parsed body.
typedef FailedCall = ({int status, Object? body});

/// One search as an engine is asked for it: the query and nothing of the conversation.
class SearchCall {
  const SearchCall({
    required this.query,
    required this.maxResults,
    required this.model,
    required this.apiKey,
    this.freshness,
    this.baseUrl,
  });
  final String query;
  final int maxResults;
  final String? freshness;
  final String model;

  /// The provider's key, read for this call (into a header only).
  final String apiKey;

  /// The provider's API base where it has a region (Kimi, Qwen).
  final String? baseUrl;
}

/// The one HTTP request of a search: POST, JSON, the key in a header - never in the URL.
typedef SearchHttp = ({String url, Map<String, String> headers, String body});

/// What a provider answered, parsed: raw third-party values until the core cleans them.
class SearchParsed {
  const SearchParsed({required this.results, this.summary, this.usage, this.failure});
  final List<Map<String, Object?>> results;
  final String? summary;
  final ({int input, int output, int reasoning})? usage;
  final SearchFailureKind? failure;
}

/// A provider's server-side web search as a request builder and a parser (`SearchApi`).
class SearchApi {
  const SearchApi({required this.request, required this.parse, required this.note});
  final SearchHttp Function(SearchCall call) request;
  final SearchParsed Function(Object? json) parse;
  final String Function(String model) note;
}

/// How a provider searches (`ProviderSearch`): which of its models can, the app's order, the
/// request (none: the core's Google provider), what a failed call means where the status alone
/// does not say it.
class ProviderSearch {
  const ProviderSearch({required this.can, required this.rank, this.api, this.failure});
  final bool Function(ModelInfo m) can;
  final List<num> Function(ModelInfo m) rank;
  final SearchApi? api;
  final SearchFailureKind? Function(FailedCall call)? failure;
}

// ── common (`providers/search/common.ts`) ──

const searchInstruction =
    'You are a web search front end. Always search the web for the query, then report in a few '
    'short sentences what the sources say, citing them. Facts only, no advice, no questions.';

const searchMaxOutputTokens = 1024;

/// A search's whole request, in ms; the most of an answer that is read.
const searchTimeoutMsApp = 45000;
const searchMaxAnswerBytes = 4000000;

const _since = {
  'day': 'the last day',
  'week': 'the last week',
  'month': 'the last month',
  'year': 'the last year',
};

String searchPrompt(String query, String? freshness) =>
    _since[freshness] == null ? query : '$query\n\n(Only sources from ${_since[freshness]}.)';

Map<String, Object?> _record(Object? v) =>
    v is Map ? {for (final e in v.entries) '${e.key}': e.value} : const {};
List<Object?> _list(Object? v) => v is List ? v : const [];
int _count(Object? v) => v is num && v.isFinite && v > 0 ? v.floor() : 0;

final _link = RegExp(r'\(?\[([^\]]*)\]\([^)\s]*\)\)?');
final _sentenceEnd = RegExp(r'[.!?。！？](?:\s+|$)|\n+');

/// The sentence of an answer that a citation at [at] closes, without its Markdown links.
String citedSentence(String text, Object? at) {
  if (at is! int || at <= 0) return '';
  final before = text
      .substring(0, at < text.length ? at : text.length)
      .replaceFirst(RegExp(r'[\s(\[]+$'), '');
  var from = 0;
  for (final m in _sentenceEnd.allMatches(before)) {
    if (m.end < before.length) from = m.end;
  }
  final s = before.substring(from).replaceAll(_link, '').replaceAll(RegExp(r'\s+'), ' ').trim();
  return s.length > 400 ? s.substring(s.length - 400) : s;
}

/// The results of one answer, each source once by its URL, in the order first seen.
class Sources {
  final _byUrl = <String, ({Object? title, Object? date, List<String> said})>{};

  void add(Object? url, Object? title, [String? said, Object? date]) {
    if (url is! String || url.isEmpty) return;
    var entry = _byUrl[url] ?? (title: title, date: date, said: <String>[]);
    if ((entry.title == null || entry.title == '') && title is String) {
      entry = (title: title, date: entry.date, said: entry.said);
    }
    if (entry.date == null && date != null) {
      entry = (title: entry.title, date: date, said: entry.said);
    }
    _byUrl[url] = entry;
    final text = said?.trim() ?? '';
    if (text.isNotEmpty && !entry.said.contains(text)) entry.said.add(text);
  }

  List<Map<String, Object?>> results() => [
    for (final e in _byUrl.entries)
      {
        'title': e.value.title,
        'url': e.key,
        'snippet': e.value.said.join(' … '),
        if (e.value.date != null) 'date': e.value.date,
      },
  ];
}

// ── the APIs ──

/// Anthropic's web search: the Messages API's server tool, one search (`search/anthropic.ts`).
const anthropicSearchUrl = 'https://api.anthropic.com/v1/messages';
const anthropicSearchTool = 'web_search_20250305';

const _anthropicInAnswer = {
  'too_many_requests': SearchFailureKind.quota,
  'max_uses_exceeded': SearchFailureKind.failed,
  'invalid_tool_input': SearchFailureKind.failed,
  'query_too_long': SearchFailureKind.failed,
  'request_too_large': SearchFailureKind.failed,
  'unavailable': SearchFailureKind.failed,
};

final anthropicSearch = SearchApi(
  request: (call) => (
    url: anthropicSearchUrl,
    headers: {
      'x-api-key': call.apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
      'content-type': 'application/json',
    },
    body: jsonEncode({
      'model': call.model,
      'max_tokens': searchMaxOutputTokens,
      'system': searchInstruction,
      'messages': [
        {'role': 'user', 'content': searchPrompt(call.query, call.freshness)},
      ],
      'tools': [
        {'type': anthropicSearchTool, 'name': 'web_search', 'max_uses': 1},
      ],
    }),
  ),
  parse: (json) {
    final body = _record(json);
    final sources = Sources();
    final quoted = <({Object? url, Object? title, Object? text})>[];
    var summary = '';
    SearchFailureKind? failure;
    for (final raw in _list(body['content'])) {
      final block = _record(raw);
      if (block['type'] == 'web_search_tool_result') {
        final content = block['content'];
        if (content is List) {
          for (final r in content.map(_record)) {
            if (r['type'] == 'web_search_result') {
              sources.add(r['url'], r['title'], null, r['page_age']);
            }
          }
        } else {
          final code = _record(content)['error_code'];
          failure = (code is String ? _anthropicInAnswer[code] : null) ?? SearchFailureKind.failed;
        }
      } else if (block['type'] == 'text' && block['text'] is String) {
        summary += block['text']! as String;
        for (final c in _list(block['citations']).map(_record)) {
          if (c['type'] == 'web_search_result_location') {
            quoted.add((url: c['url'], title: c['title'], text: c['cited_text']));
          }
        }
      }
    }
    for (final q in quoted) {
      sources.add(q.url, q.title, q.text is String ? q.text! as String : null);
    }
    final usage = _record(body['usage']);
    final input =
        _count(usage['input_tokens']) +
        _count(usage['cache_creation_input_tokens']) +
        _count(usage['cache_read_input_tokens']);
    final output = _count(usage['output_tokens']);
    final results = sources.results();
    return SearchParsed(
      results: results,
      summary: summary.trim().isEmpty ? null : summary,
      usage: input > 0 || output > 0 ? (input: input, output: output, reasoning: 0) : null,
      failure: failure != null && results.isEmpty ? failure : null,
    );
  },
  note: (model) =>
      'Web search by Anthropic ($model): a snippet is text that model quoted from the page; a result without one is a page the search returned; the summary is the model\'s own words.',
);

/// The Responses API's hosted `web_search`: OpenAI, Kimi and Qwen (`search/responses.ts`).
SearchApi responsesSearch({
  required String Function(SearchCall call) base,
  required String vendor,
  Map<String, Object?> Function(String model)? extra,
}) => SearchApi(
  request: (call) => (
    url: '${base(call).replaceFirst(RegExp(r'/+$'), '')}/responses',
    headers: {'authorization': 'Bearer ${call.apiKey}', 'content-type': 'application/json'},
    body: jsonEncode({
      'model': call.model,
      'instructions': searchInstruction,
      'input': searchPrompt(call.query, call.freshness),
      'tools': [
        {'type': 'web_search'},
      ],
      'include': ['web_search_call.action.sources'],
      'max_output_tokens': searchMaxOutputTokens,
      ...?extra?.call(call.model),
    }),
  ),
  parse: (json) {
    final body = _record(json);
    final output = _list(body['output']).map(_record).toList();
    final sources = Sources();
    var summary = '';
    for (final item in output) {
      if (item['type'] != 'message') continue;
      for (final part in _list(item['content']).map(_record)) {
        final text = part['text'];
        if (part['type'] != 'output_text' || text is! String) continue;
        summary += text;
        for (final a in _list(part['annotations']).map(_record)) {
          if (a['type'] == 'url_citation') {
            sources.add(a['url'], a['title'], citedSentence(text, a['start_index']));
          }
        }
      }
    }
    for (final item in output) {
      if (item['type'] != 'web_search_call') continue;
      for (final s in _list(_record(item['action'])['sources']).map(_record)) {
        sources.add(s['url'], s['title']);
      }
    }
    final usage = _record(body['usage']);
    final input = _count(usage['input_tokens']);
    final out = _count(usage['output_tokens']);
    final reasoning = _count(_record(usage['output_tokens_details'])['reasoning_tokens']);
    return SearchParsed(
      results: sources.results(),
      summary: summary.trim().isEmpty ? null : summary,
      usage: input > 0 || out > 0
          ? (input: input, output: out, reasoning: reasoning < out ? reasoning : out)
          : null,
    );
  },
  note: (model) =>
      'Web search by $vendor ($model): a snippet is that model\'s sentence citing the source, not a quote from the page; a result without one is a page the search consulted; the summary is the model\'s own words.',
);

/// OpenRouter's `web` plugin (Exa) on a chat completion of its own (`search/openrouter.ts`).
const openrouterSearchUrl = 'https://openrouter.ai/api/v1/chat/completions';

final openrouterSearch = SearchApi(
  request: (call) => (
    url: openrouterSearchUrl,
    headers: {'authorization': 'Bearer ${call.apiKey}', 'content-type': 'application/json'},
    body: jsonEncode({
      'model': call.model,
      'messages': [
        {'role': 'system', 'content': searchInstruction},
        {'role': 'user', 'content': searchPrompt(call.query, call.freshness)},
      ],
      'plugins': [
        {'id': 'web', 'engine': 'exa', 'max_results': call.maxResults},
      ],
      'max_tokens': searchMaxOutputTokens,
    }),
  ),
  parse: (json) {
    final body = _record(json);
    final message = _record(_record(_list(body['choices']).firstOrNull)['message']);
    final text = message['content'] is String ? message['content']! as String : '';
    final sources = Sources();
    for (final a in _list(message['annotations']).map(_record)) {
      if (a['type'] != 'url_citation') continue;
      final c = _record(a['url_citation']);
      final content = c['content'];
      final said = content is String && content.trim().isNotEmpty
          ? content
          : citedSentence(text, c['start_index']);
      sources.add(c['url'], c['title'], said);
    }
    final usage = _record(body['usage']);
    final input = _count(usage['prompt_tokens']);
    final out = _count(usage['completion_tokens']);
    final reasoning = _count(_record(usage['completion_tokens_details'])['reasoning_tokens']);
    return SearchParsed(
      results: sources.results(),
      summary: text.trim().isEmpty ? null : text,
      usage: input > 0 || out > 0
          ? (input: input, output: out, reasoning: reasoning < out ? reasoning : out)
          : null,
    );
  },
  note: (model) =>
      'Web search through OpenRouter (Exa, with $model): a snippet is an excerpt of the page as the search returned it, or that model\'s sentence citing it; the summary is the model\'s own words.',
);

// ── the providers (`providers/<id>.ts`' `search`) ──

/// `versionOfId`: the first number (and its minor) of an id without its vendor.
List<num> versionOfId(String id) {
  final m = RegExp(r'(\d+)(?:\.(\d+))?').firstMatch(id.replaceFirst(RegExp(r'^.*/'), ''));
  return m == null ? [0, 0] : [int.parse(m[1]!), int.parse(m[2] ?? '0')];
}

Map<String, Object?>? _errorOf(Object? body) {
  final e = _record(body)['error'];
  return e is Map ? _record(e) : null;
}

/// `failureWord`: the API's code word (status, type or code), when it is one.
String? failureWord(FailedCall call) {
  final e = _errorOf(call.body);
  for (final w in [e?['status'], e?['type'], e?['code']]) {
    if (w is String && RegExp(r'^[\w.-]{1,64}$').hasMatch(w)) return w;
  }
  return null;
}

/// The model the core's Google provider grounds with by default (`GOOGLE_SEARCH_DEFAULT`).
const googleSearchDefault = 'gemini-2.5-flash-lite';

const _googleKeyReasons = {
  'API_KEY_INVALID',
  'API_KEY_SERVICE_BLOCKED',
  'API_KEY_HTTP_REFERRER_BLOCKED',
  'API_KEY_IP_ADDRESS_BLOCKED',
  'API_KEY_ANDROID_APP_BLOCKED',
  'API_KEY_IOS_APP_BLOCKED',
  'SERVICE_DISABLED',
  'CONSUMER_SUSPENDED',
};

// `FAMILY_DATA.google.nonChat` of the app.
final _googleNonChat = RegExp(
  '(tts|image|embedding|^aqa|live|lyria|genie|robotics|computer-use|transcribe|native-audio|banana|antigravity|deep-research|decision)',
);

final _anthropicSearches = RegExp(
  r'^claude-(?:(?:opus|sonnet|haiku)-4-[5-9]|(?:opus|sonnet|haiku|fable|mythos)-[5-9](?:-\d+)?(?:-\d{8})?$|mythos-preview)',
);

List<num> _claudeVersion(String id) {
  final m = RegExp(r'-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$').firstMatch(id);
  return m == null ? [0, 0] : [int.parse(m[1]!), int.parse(m[2] ?? '0')];
}

final _openaiSearches = RegExp(r'^(?:gpt-(?:4\.1|4o|[5-9])|o[34])(?:[.-]|$)');
final _openaiNotSearch = RegExp(
  r'nano|pro|codex|chat-latest|search|realtime|audio|tts|transcribe|image|instruct',
);
bool _openaiReasons(String id) => RegExp(r'^(?:gpt-[5-9]|o\d)').hasMatch(id);

const openaiBaseUrl = 'https://api.openai.com/v1';

/// Each provider's search; a provider without one (DeepSeek) does not search here.
final Map<String, ProviderSearch> providerSearch = {
  'google': ProviderSearch(
    can: (m) =>
        m.id.startsWith('gemini-') &&
        m.tools &&
        !_googleNonChat.hasMatch(m.id) &&
        !RegExp(r'omni|customtools|transcribe|^gemini-4-').hasMatch(m.id),
    rank: (m) => [
      m.id == googleSearchDefault ? 1 : 0,
      m.id.contains('flash-lite')
          ? 3
          : m.id.contains('flash')
          ? 2
          : 1,
      RegExp(r'preview|exp|latest').hasMatch(m.id) ? 0 : 1,
      ...versionOfId(m.id),
    ],
    failure: (call) {
      final details = _errorOf(call.body)?['details'];
      return details is List &&
              details.any((d) => _googleKeyReasons.contains('${_record(d)['reason']}'))
          ? SearchFailureKind.refused
          : null;
    },
  ),
  'anthropic': ProviderSearch(
    can: (m) => _anthropicSearches.hasMatch(m.id),
    rank: (m) => [
      m.id.contains('haiku')
          ? 3
          : m.id.contains('sonnet')
          ? 2
          : m.id.contains('opus')
          ? 1
          : 0,
      ..._claudeVersion(m.id),
    ],
    api: anthropicSearch,
    failure: (call) {
      final e = _errorOf(call.body);
      final message = e?['message'] is String ? e!['message']! as String : '';
      return call.status == 400 &&
              e?['type'] == 'invalid_request_error' &&
              RegExp('web search', caseSensitive: false).hasMatch(message) &&
              RegExp('not enabled|disabled', caseSensitive: false).hasMatch(message)
          ? SearchFailureKind.disabled
          : null;
    },
  ),
  'openai': ProviderSearch(
    can: (m) => _openaiSearches.hasMatch(m.id) && !_openaiNotSearch.hasMatch(m.id),
    rank: (m) => [
      m.id.contains('mini') ? 1 : 0,
      _openaiReasons(m.id) ? 1 : 0,
      ...versionOfId(m.id),
    ],
    api: responsesSearch(
      base: (_) => openaiBaseUrl,
      vendor: 'OpenAI',
      extra: (model) => {
        'tool_choice': 'required',
        'store': false,
        if (_openaiReasons(model)) 'reasoning': {'effort': 'low'},
      },
    ),
  ),
  'openrouter': ProviderSearch(
    can: (m) => m.tools,
    rank: (m) {
      final p = m.price;
      return [
        p != null && p.input + p.output > 0 ? 1 : 0,
        p != null ? -(p.input + p.output) : double.negativeInfinity,
        m.created ?? 0,
      ];
    },
    api: openrouterSearch,
  ),
  'kimi': ProviderSearch(
    can: (m) => RegExp(r'^kimi-k3(?:[.-]|$)').hasMatch(m.id),
    rank: (m) => [m.id.contains('highspeed') ? 0 : 1, ...versionOfId(m.id)],
    api: responsesSearch(
      base: (call) => call.baseUrl ?? '',
      vendor: 'Kimi',
      extra: (_) => {
        'reasoning': {'effort': 'low'},
      },
    ),
  ),
  'qwen': ProviderSearch(
    can: (m) => RegExp(r'^qwen(?:4|3\.[5-9])?-(?:max|plus|flash)$').hasMatch(m.id),
    rank: (m) => [
      m.id.contains('flash')
          ? 3
          : m.id.contains('plus')
          ? 2
          : 1,
      ...versionOfId(m.id.replaceFirst(RegExp(r'^qwen-'), 'qwen0-')),
    ],
    api: responsesSearch(base: (call) => call.baseUrl ?? '', vendor: 'Qwen'),
  ),
};

/// What each provider's API says when a model is not available to the key (`ProviderDef.
/// isUnavailable`): a failed search's (`searchFailureOf`) and a failed model call's
/// (`app/unavailable.dart`, the app's `watchModel`). Every signal is specific: a false
/// "unavailable" would name a model the key CAN use, so anything unclear is not.
bool isModelUnavailable(String provider, FailedCall call) {
  final e = _errorOf(call.body);
  final s = call.status;
  String str(Object? v) => v is String ? v : '';
  if (isServerProvider(provider)) return _serverModelUnavailable(e, call);
  // The gateway's own: a retired model, and what an OpenAI-compatible server says of one it has
  // not (the app's `cloudflare-gateway.ts` `isUnavailable`).
  if (isGatewayProvider(provider)) {
    return gatewayModelGone(call.status, call.body) || _serverModelUnavailable(e, call);
  }
  switch (provider) {
    case 'google':
      final details = e?['details'] is List ? (e!['details']! as List).map(_record).toList() : [];
      if (details.any((d) => _googleKeyReasons.contains(d['reason']))) return false;
      final status = str(e?['status']);
      if (s == 404) return status == 'NOT_FOUND' || status.isEmpty;
      if (s == 403) return status == 'PERMISSION_DENIED';
      if (s == 429) {
        final zero =
            details.any(
              (d) => _list(
                d['violations'],
              ).map(_record).any((v) => v['quotaValue'] == '0' || v['quotaValue'] == 0),
            ) ||
            RegExp(r'\blimit:\s*0(?![\d.])').hasMatch(str(e?['message']));
        return status == 'RESOURCE_EXHAUSTED' && zero;
      }
      return false;
    case 'anthropic':
      return (s == 404 && e?['type'] == 'not_found_error') ||
          (s == 403 && e?['type'] == 'permission_error');
    case 'openai':
      final code = str(e?['code']);
      final message = str(e?['message']);
      if (code == 'model_not_found') return s == 404 || s == 403;
      if (s == 403) {
        return RegExp(r'\bmodel\b', caseSensitive: false).hasMatch(message) &&
            RegExp(r'\baccess\b', caseSensitive: false).hasMatch(message);
      }
      if (s == 404) return RegExp(r'\bmodel\b', caseSensitive: false).hasMatch(message);
      return false;
    case 'openrouter':
      final metadata = _record(e?['metadata']);
      if (s == 402 || s == 404) return true;
      if (s == 403) return metadata['reasons'] == null && metadata['flagged_input'] == null;
      return false;
    case 'kimi':
      return s == 404 && e?['type'] == 'resource_not_found_error';
    case 'qwen':
      if (s != 403 && s != 404) return false;
      const codes = {
        'model_not_found',
        'ModelNotFound',
        'Model.AccessDenied',
        'Endpoint.AccessDenied',
        'AllocationQuota.FreeTierOnly',
      };
      return [e?['code'], e?['type']].any((w) => w is String && codes.contains(w));
  }
  return false;
}

/// A server's (`local.ts`' `isUnavailable`): Cloudflare AI Gateway's refusals of a model it
/// lists and does not serve - no such provider (2008), not a chat model (2020), no key of that
/// vendor (2049), and Workers AI's own behind it: no such model (5007), a model taken out of
/// service (5028) -, else a 400 or 404 that says the model is not there.
bool _serverModelUnavailable(Map<String, Object?>? error, FailedCall call) {
  final raw = call.body;
  final top = _record(raw is List && raw.isNotEmpty ? raw.first : raw);
  final code = int.tryParse('${top['internalCode']}');
  if (top['name'] == 'AiGatewayError' && const {2008, 2020, 2049}.contains(code)) return true;
  if (top['name'] == 'AiError' && const {5007, 5028}.contains(code)) return true;
  if (call.status != 404 && call.status != 400) return false;
  final words = [error?['code'], error?['type'], error?['message'], top['error'], top['message']];
  final missing = RegExp(
    'model_not_found|model .*not found|does not exist|no model',
    caseSensitive: false,
  );
  return words.any((w) => w is String && missing.hasMatch(w));
}

bool _noBalance(String provider, FailedCall call) {
  final word = failureWord(call);
  return switch (provider) {
    'kimi' => call.status == 429 && word == 'exceeded_current_quota_error',
    'qwen' => call.status == 400 && word == 'Arrearage',
    _ => false,
  };
}

// ── the choice (`models/search.ts`) ──

/// Whether a provider can search the web here at all.
bool canSearch(String provider) => providerSearch.containsKey(provider);

/// The models of a listing that can run the provider's search.
List<ModelInfo> searchModels(String provider, List<ModelInfo> models) {
  final s = providerSearch[provider];
  return s == null
      ? const []
      : [
          for (final m in models)
            if (s.can(m)) m,
        ];
}

int _compare(List<num> a, List<num> b) {
  final n = a.length > b.length ? a.length : b.length;
  for (var i = 0; i < n; i++) {
    final d = (i < b.length ? b[i] : 0) - (i < a.length ? a[i] : 0);
    if (d != 0 && !d.isNaN) return d > 0 ? 1 : -1;
  }
  return 0;
}

/// The model a provider searches with: the person's choice while the listing has it, else the
/// cheapest that searches (`pickSearchModel`).
({ModelInfo model, bool chosen})? pickSearchModel(
  String provider,
  List<ModelInfo> models, [
  String? override,
]) {
  final s = providerSearch[provider];
  if (s == null) return null;
  final candidates = searchModels(provider, models);
  final chosen = override == null ? null : candidates.where((m) => m.id == override).firstOrNull;
  if (chosen != null) return (model: chosen, chosen: true);
  final sorted = [...candidates]
    ..sort((a, b) {
      final c = _compare(s.rank(a), s.rank(b));
      return c != 0 ? c : a.id.compareTo(b.id);
    });
  return sorted.isEmpty ? null : (model: sorted.first, chosen: false);
}

/// The provider that searches: none while search is off; the person's choice while it can; the
/// chat's provider when it can; else the first connected one that can.
String? resolveSearchProvider({
  required bool enabled,
  required String? chosen,
  required String? operator,
  required List<String> connected,
}) {
  final able = connected.where(canSearch).toList();
  if (!enabled) return null;
  if (chosen != null && able.contains(chosen)) return chosen;
  if (operator != null && able.contains(operator)) return operator;
  return able.firstOrNull;
}

/// What a failed search call means (`searchFailureOf`).
SearchFailureKind searchFailureOf(String provider, FailedCall? call) {
  if (call == null) return SearchFailureKind.network;
  final own = providerSearch[provider]?.failure?.call(call);
  if (own != null) return own;
  if (_noBalance(provider, call) || call.status == 402) return SearchFailureKind.noBalance;
  if (call.status == 404 || isModelUnavailable(provider, call)) return SearchFailureKind.notOffered;
  if (call.status == 429) return SearchFailureKind.quota;
  if (call.status == 401 || call.status == 403) return SearchFailureKind.refused;
  return SearchFailureKind.failed;
}

// ── the engine (`agent/search.ts`) ──

/// What the model reads of a failed search: the provider, the model, the status - never a body.
String searchFailureMessage(String label, String model, SearchFailureKind kind, [int? status]) {
  final why = switch (kind) {
    SearchFailureKind.quota =>
      'the search quota of this model on this key is used up for now, or its plan has none',
    SearchFailureKind.notOffered => 'this model is not available to this key',
    SearchFailureKind.refused => 'the key was refused',
    SearchFailureKind.noBalance => 'the account has no balance left',
    SearchFailureKind.disabled => 'web search is switched off for this account',
    SearchFailureKind.failed => 'the search failed',
    SearchFailureKind.network => 'there was no answer',
  };
  return 'web_search failed: $label web search ($model)${status != null ? ' answered HTTP $status' : ''}: $why. Do not search again for this answer: the person is told. Answer without it.';
}

/// The search in use: whose, with which model.
class SearchChoice {
  const SearchChoice({required this.provider, required this.label, required this.modelId});
  final String provider;

  /// The provider's name (what the chat calls it).
  final String label;
  final String modelId;
}

/// What an engine needs of the app: the key read at the call, the region's base, the transport
/// (a test's), and where a failure is reported.
class SearchDeps {
  const SearchDeps({required this.key, this.baseUrl, this.transport, required this.report});
  final Future<String?> Function() key;
  final String? baseUrl;
  final EgressTransport? transport;
  final void Function(SearchFailure failure) report;
}

Object? _json(String text) {
  try {
    return jsonDecode(text);
  } on FormatException {
    return null;
  }
}

/// An engine: one request to the provider's own search, with its own key, to its own host only.
/// Throws (a tool error the model reads) when the search did not run - and reports why.
SearchEngine searchEngine(SearchChoice choice, SearchApi api, SearchDeps deps) {
  final provider = choice.provider;
  final model = choice.modelId;
  Never fail(SearchFailureKind kind, [int? status]) {
    deps.report(SearchFailure(provider: provider, model: model, kind: kind, status: status));
    throw StateError(searchFailureMessage(choice.label, model, kind, status));
  }

  return (query, options) async {
    final key = await deps.key();
    if (key == null || key.isEmpty) fail(SearchFailureKind.refused);
    final http = api.request(
      SearchCall(
        query: query,
        maxResults: options.maxResults,
        freshness: options.freshness,
        model: model,
        apiKey: key,
        baseUrl: deps.baseUrl,
      ),
    );
    final url = Uri.parse(http.url);
    // Bound to the host the request was built for: https, POST only, no redirect, nothing of the
    // person's sent along, the answer bounded in size and time.
    final guarded = createGuardedFetch(
      EgressPolicy(
        allow: [url.host],
        methods: const ['POST'],
        followRedirects: false,
        maxRedirects: 0,
        maxResponseBytes: searchMaxAnswerBytes,
        timeoutMs: searchTimeoutMsApp,
        fetch: deps.transport,
      ),
    );
    EgressResponse res;
    String text;
    try {
      res = await guarded(
        url,
        method: 'POST',
        headers: http.headers,
        body: http.body,
        signal: options.signal,
      );
      text = await res.text();
    } catch (_) {
      if (options.signal?.aborted ?? false) rethrow;
      fail(SearchFailureKind.network);
    }
    final json = _json(text);
    if (!res.ok) fail(searchFailureOf(provider, (status: res.status, body: json)), res.status);
    final parsed = api.parse(json);
    if (parsed.failure != null) fail(parsed.failure!, res.status);
    final u = parsed.usage;
    return SearchEngineAnswer(
      results: parsed.results,
      usage: u == null
          ? null
          : SearchUsage(
              inputTokens: u.input,
              outputTokens: u.output,
              totalTokens: u.input + u.output,
              reasoningTokens: u.reasoning,
            ),
      summary: parsed.summary,
      note: api.note(model),
    );
  };
}

/// The core's search config for a choice: Google's built-in provider (its key read through
/// [googleKeyRef] from the run's credentials), or an engine. Null without a choice.
SearchConfig? searchConfigOf(SearchChoice? choice, SearchDeps deps, {EgressTransport? fetch}) {
  if (choice == null) return null;
  final s = providerSearch[choice.provider];
  if (s == null) return null;
  final api = s.api;
  if (api == null) {
    if (choice.provider != 'google') return null;
    return SearchConfig(
      provider: 'google',
      credentialRef: googleKeyRef,
      model: choice.modelId,
      fetch: fetch,
    );
  }
  return SearchConfig(engine: searchEngine(choice, api, deps));
}

/// The ref the core's Google provider asks the run's credentials for (`searchKeyStore`).
const googleKeyRef = 'google';

/// [config] with web search on. The core cuts `config.search`'s results to what `egress` lets
/// `web_fetch` open, and the hosts listed there are for reading, not for searching. So beside
/// `egress` the same tool is mounted with a policy of its own: any public site.
AgentConfig withWebSearch(AgentConfig config, SearchConfig search, CredentialStore? credentials) {
  final egress = config.egress;
  if (egress is! EgressPolicy) {
    return config.copyWith(search: search, credentials: credentials);
  }
  return config.copyWith(
    credentials: credentials,
    tools: {
      ...?createSearchTools(
        search,
        EgressPolicy(protocols: const ['https', 'http'], deny: egress.deny),
        credentials,
      ),
      ...?config.tools,
    },
  );
}

/// The run's credentials with the Google search key added: [googleKeyRef] is answered with the
/// Google key (read at each call, bound to Google's own endpoint), every other ref by [inner] -
/// the store scoped to the run's stages. It only reads.
class SearchKeyStore implements CredentialStore {
  const SearchKeyStore(this.inner, this.googleKey);
  final CredentialStore inner;
  final Future<String?> Function() googleKey;

  @override
  Future<String?> getApiKey(String credentialRef) async {
    if (credentialRef == googleKeyRef) {
      final stage = await inner.getApiKey(credentialRef);
      return stage ?? await googleKey();
    }
    return inner.getApiKey(credentialRef);
  }
}

/// What a search costs, per provider (the app's `search.cost*`).
Map<String, String> get searchCost => {
  'google': tr('search.costGoogle'),
  'anthropic': tr('search.costAnthropic'),
  'openai': tr('search.costOpenai'),
  'openrouter': tr('search.costOpenrouter'),
  'kimi': tr('search.costKimi'),
  'qwen': tr('search.costQwen'),
};

String get searchTokensNote => tr('search.tokens');

/// Why a search did not run, in the app's words (`searchReason` of `ChatScreen`).
String searchReasonText(SearchFailure f) {
  final status = f.status?.toString() ?? '';
  return switch (f.kind) {
    SearchFailureKind.quota => tr('search.quota', {'status': status.isEmpty ? '429' : status}),
    SearchFailureKind.notOffered => tr('search.notOffered', {
      'status': status.isEmpty ? '404' : status,
    }),
    SearchFailureKind.disabled => tr('search.disabled'),
    SearchFailureKind.refused => f.status == 403 ? tr('err.forbidden') : tr('err.unauthorized'),
    SearchFailureKind.noBalance => tr('err.noBalance', {'status': status.isEmpty ? '402' : status}),
    SearchFailureKind.network => tr('err.network'),
    SearchFailureKind.failed => tr('err.server', {'status': status.isEmpty ? '—' : status}),
  };
}
