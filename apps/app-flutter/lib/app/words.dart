// The app's sentences for a provider's failure and for the roles (`apps/app`'s `i18n/en.ts`:
// `err.*`, `tiers.*`, `reason.*`), as the app says them - never the provider's own text, which can
// quote the key. The person's OWN server is the exception: a bare status says nothing there (any
// program may be behind the address), so what it said is shown, with its key and extra headers
// already taken out (`servers/server_calls.dart`).

import 'package:dudko_agent/dudko_agent.dart';

import '../servers/server_calls.dart' show serverAnswerIn;
import 'i18n.dart';

/// The thinking levels as the fine settings and the roles name them.
Map<String, String> get thinkingWords => {
  'off': tr('img.off'),
  'low': tr('tune.optLow'),
  'medium': tr('tune.optMedium'),
  'high': tr('tune.optHigh'),
  'xhigh': tr('fl.tune.xhigh'),
  'max': tr('fl.tune.max'),
  'budget': tr('tune.optBudget'),
};

/// A failed key check or listing, in words (`toUserError` of a [ProviderError]).
String providerErrorText(Object error) {
  if (error is! ProviderError) {
    return tr('err.network');
  }
  final status = error.status;
  return switch (error.code) {
    'unauthorized' => tr('err.unauthorized', {'status': '${status ?? 401}'}),
    'forbidden' => tr('err.forbidden'),
    'rate-limited' => tr('err.rateLimited'),
    'no-balance' => tr('err.noBalance', {'status': '${status ?? 402}'}),
    'not-found' => tr('err.notFound'),
    'server' => tr('err.server', {'status': '${status ?? 500}'}),
    'bad-response' => tr('err.badResponse'),
    'invalid-credential' => tr('err.invalidCredential'),
    'no-models' => tr('err.noModels'),
    'local-no-models' => tr('err.localNoModels'),
    'local-url-invalid' => tr('err.localUrlInvalid'),
    'local-url-scheme' => tr('err.localUrlScheme'),
    'local-url-insecure' => tr('err.localUrlInsecure'),
    'local-url-userinfo' => tr('err.localUrlUserinfo'),
    'local-url-query' => tr('err.localUrlQuery'),
    'local-url-outside' => tr('err.localUrlOutside', {'base': error.detail?['base'] ?? '—'}),
    'local-header' => tr('err.localHeader', {'name': error.detail?['name'] ?? '?'}),
    'local-window' => tr('err.localWindow'),
    'local-unreachable' => tr('err.localUnreachable', {'url': error.detail?['url'] ?? '—'}),
    'local-cors' => tr('err.localCors', {
      'url': error.detail?['url'] ?? '—',
      'origin': error.detail?['origin'] ?? '—',
      'fix': error.detail?['fix'] ?? '—',
    }),
    'local-blocked' => tr('err.localBlocked', {'url': error.detail?['url'] ?? '—'}),
    'cf-access-pair' => tr('err.cfAccessPair'),
    'cf-url-invalid' => tr('err.cfUrlInvalid'),
    'cf-model' => tr('err.cfModel'),
    'cf-refused' => tr('err.cfRefused', {'status': '${status ?? 403}'}),
    'cf-host' => tr('err.cfHost', {'origin': error.detail?['origin'] ?? '—'}),
    'cf-cors' => tr('err.cfCors', {
      'url': error.detail?['url'] ?? '—',
      'origin': error.detail?['origin'] ?? '—',
    }),
    'cf-unreachable' => tr('err.cfUnreachable', {'url': error.detail?['url'] ?? '—'}),
    'offline' => tr('err.offline'),
    _ => tr('err.network'),
  };
}

/// What one of the person's servers answered a run's call with, in the chat's words; null when
/// [content] carries no such answer, or of a server that is not theirs ([serverName]).
String? serverSaidWords(String content, String? Function(String id) serverName) {
  final answer = serverAnswerIn(content);
  if (answer == null) return null;
  final name = serverName(answer.id);
  if (name == null) return null;
  // Status 0: the app's own refusal to send (the address or a header breaks a rule).
  if (answer.status == 0) return providerErrorText(ProviderError(answer.words));
  if (answer.words.isEmpty) return providerErrorText(errorOfStatus(answer.status));
  return tr('err.serverSaid', {
    'server': name,
    'status': '${answer.status}',
    'message': answer.words,
  });
}

/// A blocked step's summary with each line of a server's answer in the chat's words (the web
/// app's `blockedText`); every other line as it is.
String blockedStepWords(String summary, String? Function(String id) serverName) =>
    [for (final line in summary.split('\n')) serverSaidWords(line, serverName) ?? line].join('\n');

/// A role's name (`tiers.smart` / `medium` / `cheap`).
String tierName(String tier) => switch (tier) {
  'smart' => tr('tiers.smart'),
  'medium' => tr('tiers.medium'),
  _ => tr('tiers.cheap'),
};

/// What a role does (`tiers.*Hint`).
String tierHint(String tier) => switch (tier) {
  'smart' => tr('tiers.smartHint'),
  'medium' => tr('tiers.mediumHint'),
  _ => tr('tiers.cheapHint'),
};

/// Why a model got its role (`reason.*`).
String reasonText(PickReason r) => switch (r.code) {
  'newest' when r.preview == true => tr('reason.newestPreview', {'family': r.family}),
  'newest' => tr('reason.newest', {'family': r.family}),
  'cheapest' => tr('reason.cheapest'),
  'priciest' => tr('reason.priciest'),
  'middle' => tr('reason.middle'),
  'nearest' => tr('reason.nearest'),
  'reused' => tr('reason.reused', {'tier': tierName(r.of ?? 'smart')}),
  'only' => tr('reason.only'),
  'override' => tr('reason.override'),
  'across' when r.across != null => tr('reason.across', {'reason': reasonText(r.across!)}),
  _ => '',
};

/// A count of tokens the way the app writes it (`1,048,576`).
/// A count of tokens as the app says it (`formatTokens`: `Intl.NumberFormat`'s compact notation,
/// one decimal at most): 1,048,576 → "1M", 131,072 → "131.1K", 900 → "900".
String compactTokens(int n) {
  if (trCompact(n) case final s?) return s;
  String one(double v) {
    final s = v.toStringAsFixed(1);
    return s.endsWith('.0') ? s.substring(0, s.length - 2) : s;
  }

  if (n < 1000) return '$n';
  if (n < 999950) return '${one(n / 1000)}K';
  if (n < 999950000) return '${one(n / 1e6)}M';
  return '${one(n / 1e9)}B';
}

/// A listing's date (`tiers.updated`'s `{date}`: the day, the month, the year), as the app's
/// language writes a date (`trDate`).
String listingDate(int ms) => trDate(DateTime.fromMillisecondsSinceEpoch(ms));

/// A run's error in the app's words (`toRunError`, `err.run*`): the core's own failures
/// (`runErrorOf`: the prompt did not fit, no plan, a plan cut off, no answer) each its sentence
/// naming [model]; anything else - a provider's error, whose text is the provider's - the app's
/// general sentence, never that text. [tune]: the error is about the window or the output cap,
/// so the model's fine settings answer it (`TUNE_FOR`).
({String text, bool tune}) runErrorWords(
  String content, {
  String? model,
  int? window,
  bool windowAssumed = false,
  bool firstTurn = false,
  String? Function(String id)? serverName,
}) {
  final raw = content.startsWith('Error: ') ? content.substring(7) : content;
  final info = runErrorOf(raw);
  // One of the person's servers answered: its own words - but a window that is too small, or an
  // answer cut off, is said by the app, with the way to the model's fine settings.
  if (serverName != null && info?.kind != 'context-window' && info?.cut != true) {
    if (serverSaidWords(raw, serverName) case final said?) return (text: said, tune: false);
  }
  final name = model ?? info?.model ?? '—';
  final general = tr('err.run');
  if (info == null) return (text: general, tune: false);
  switch (info.kind) {
    case 'context-window':
      if (firstTurn) {
        return (
          text: tr('err.runOverhead', {
            'tokens': info.promptTokens == null ? '—' : compactTokens(info.promptTokens!),
            'model': name,
          }),
          tune: true,
        );
      }
      final w = info.windowTokens ?? (windowAssumed ? null : window);
      return (
        text: w == null
            ? tr('err.runContextNoSize', {'model': name})
            : tr('err.runContext', {'model': name, 'window': compactTokens(w)}),
        tune: true,
      );
    case 'no-answer':
      return (text: tr('err.runNoAnswer', {'model': name}), tune: false);
  }
  if (info.cut != true) {
    return (text: tr('err.runNoPlan', {'model': name}), tune: false);
  }
  return (
    text: tr('err.runCutOff', {'model': name, 'tokens': '${info.capTokens ?? '—'}'}),
    tune: true,
  );
}
