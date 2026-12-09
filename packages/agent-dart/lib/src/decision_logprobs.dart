// A decision model out of any OpenAI-compatible server that returns token log-probabilities
// (`decision-logprobs.ts`): the question is asked as a lettered multiple choice, the answer is
// cut to ONE token, and the probability of each option is read from `top_logprobs` - the mass of
// that option's letter, renormalised over the options' letters. The choice is the most probable
// letter; its confidence is that renormalised probability. No text is parsed: a probability the
// server did not give is never made up.
//
// A server that answers without logprobs cannot be a decision model: that is said once, and the
// model is not asked again (every later question falls back at once, with no request).

import 'dart:convert';
import 'dart:math' as math;

import 'abort.dart';
import 'decision.dart';
import 'json.dart';

/// What the request goes through: the cores pass their guarded post, pinned to the server's host.
typedef DecisionPost =
    Future<({int status, String body})> Function(
      Uri url,
      Map<String, String> headers,
      String body,
      AbortSignal? signal,
    );

/// One letter per option; a question with more options than letters is not asked.
const logprobsDecisionLetters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

const logprobsDecisionSystem =
    'You answer multiple-choice questions. Reply with exactly one capital letter: the letter of the option that fits best. No other text.';

const _noLogprobs =
    'decisionModel: the server answered without logprobs, so it cannot be a decision model (it needs `logprobs` and `top_logprobs` on /chat/completions: llama.cpp and vLLM have them). Not asked again.';

/// The user message of the question: the context as data, the question, the lettered options.
String logprobsDecisionPrompt(DecisionQuestion question) {
  final options = [
    for (var i = 0; i < question.options.length; i += 1)
      () {
        final o = question.options[i];
        final description = o.description?.trim();
        return '${logprobsDecisionLetters[i]}. ${description != null && description.isNotEmpty && description != o.id ? '${o.id}: $description' : o.id}';
      }(),
  ];
  final context = question.context?.trim();
  return [
    if (context != null && context.isNotEmpty) ...['<context>', context, '</context>', ''],
    'Question: ${question.prompt}',
    '',
    'Options:',
    ...options,
    '',
    'Answer with one letter (${logprobsDecisionLetters.substring(0, options.length).split('').join(', ')}) and nothing else.',
  ].join('\n');
}

final _edges = RegExp(r'''^[("'*]+|[)"'.:*]+$''');

// 'A', ' A', 'A.', '(A)', 'a' -> 'A'; anything else -> null.
String? _letterOf(Object? token, int count) {
  if (token is! String) return null;
  final t = token.trim().replaceAll(_edges, '').toUpperCase();
  if (t.length != 1) return null;
  final index = logprobsDecisionLetters.indexOf(t);
  return index >= 0 && index < count ? t : null;
}

// The first generated token's alternatives, in either shape servers use. null = none given.
List<({Object? token, Object? logprob})>? _alternativesOf(Object? choice) {
  final logprobs = choice is Map ? choice['logprobs'] : null;
  if (logprobs is! Map) return null;
  final content = logprobs['content'];
  if (content is List && content.isNotEmpty) {
    final first = content.first is Map ? content.first as Map : const {};
    final top = first['top_logprobs'];
    return [
      // The generated token itself counts too: it may be missing from a short top list.
      (token: first['token'], logprob: first['logprob']),
      if (top is List)
        for (final t in top)
          if (t is Map) (token: t['token'], logprob: t['logprob']),
    ];
  }
  final legacy = logprobs['top_logprobs'];
  if (legacy is List && legacy.isNotEmpty && legacy.first is Map) {
    return [for (final e in (legacy.first as Map).entries) (token: e.key, logprob: e.value)];
  }
  return null;
}

/// The probability of each option letter, renormalised over the options. Each distinct token is
/// counted once, and ' A' and 'A' add up.
Map<String, double>? logprobsDistribution(
  List<({Object? token, Object? logprob})> alternatives,
  int count,
) {
  final seen = <String>{};
  final mass = <String, double>{};
  var total = 0.0;
  for (final alt in alternatives) {
    final token = alt.token;
    if (token is! String || !seen.add(token)) continue;
    final letter = _letterOf(token, count);
    final lp = alt.logprob;
    if (letter == null || lp is! num || !lp.isFinite) continue;
    final p = math.exp(lp.toDouble());
    mass[letter] = (mass[letter] ?? 0) + p;
    total += p;
  }
  if (!(total > 0)) return null;
  return {for (final e in mass.entries) e.key: e.value / total};
}

String _short(String text, [int max = 120]) =>
    text.length > max ? '${text.substring(0, max)}…' : text;

class LogprobsDecisionModel implements DecisionModel {
  LogprobsDecisionModel({
    required String baseURL,
    required this.model,
    required this.post,
    this.apiKey,
    this.headers,
    String? name,
    int? topLogprobs,
  }) : name = name ?? 'openai-compatible:$model',
       _url = Uri.parse('${_trim(baseURL)}/chat/completions'),
       _top = math.max(2, math.min(20, topLogprobs ?? 20));

  static String _trim(String base) {
    var b = base;
    while (b.endsWith('/')) {
      b = b.substring(0, b.length - 1);
    }
    return b;
  }

  final String model;
  final DecisionPost post;
  final String? apiKey;
  final Map<String, String>? headers;
  @override
  final String name;
  final Uri _url;
  final int _top;

  // Set by the first answer without logprobs: the server cannot do this, and is not asked again.
  bool _unavailable = false;

  @override
  Future<DecisionAnswer> decide(DecisionQuestion question, DecisionCallOptions call) async {
    if (_unavailable) throw StateError(_noLogprobs);
    final count = question.options.length;
    if (count < 2 || count > logprobsDecisionLetters.length) {
      throw StateError(
        'decisionModel: a lettered question takes 2 to ${logprobsDecisionLetters.length} options, not $count',
      );
    }
    final response = await post(
      _url,
      {
        'content-type': 'application/json',
        ...?headers,
        if (apiKey != null && apiKey!.isNotEmpty) 'authorization': 'Bearer $apiKey',
      },
      jsonEncode({
        'model': model,
        'messages': [
          {'role': 'system', 'content': logprobsDecisionSystem},
          {'role': 'user', 'content': logprobsDecisionPrompt(question)},
        ],
        // One token: the letter. Nothing else is generated, so nothing else is paid for.
        'max_tokens': 1,
        'temperature': 0,
        'logprobs': true,
        'top_logprobs': _top,
      }),
      call.abortSignal,
    );
    if (response.status < 200 || response.status >= 300) {
      var message = '';
      final body = tryJsonDecode(response.body);
      if (body is Map) {
        final e = body['error'];
        message = e is String ? e : (e is Map ? '${e['message'] ?? ''}' : '');
      }
      throw StateError(
        'decisionModel: the server answered ${response.status}${message.isNotEmpty ? ': ${_short(message)}' : ''}',
      );
    }
    final body = tryJsonDecode(response.body);
    if (body is! Map) throw StateError('decisionModel: the server did not answer JSON');
    final choices = body['choices'];
    final alternatives = _alternativesOf(choices is List && choices.isNotEmpty ? choices[0] : null);
    if (alternatives == null) {
      _unavailable = true;
      throw StateError(_noLogprobs);
    }
    final distribution = logprobsDistribution(alternatives, count);
    if (distribution == null) {
      throw StateError(
        'decisionModel: none of the most likely tokens is an option letter (a model that thinks before it answers needs thinking turned off)',
      );
    }
    final best = distribution.entries.reduce((a, b) => b.value > a.value ? b : a);
    final usage = body['usage'];
    return DecisionAnswer(
      choice: question.options[logprobsDecisionLetters.indexOf(best.key)].id,
      confidence: best.value,
      usage: (
        inputTokens: usage is Map && usage['prompt_tokens'] is num
            ? (usage['prompt_tokens'] as num).toInt()
            : null,
        outputTokens: usage is Map && usage['completion_tokens'] is num
            ? (usage['completion_tokens'] as num).toInt()
            : null,
      ),
    );
  }
}
