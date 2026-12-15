// The app's sentences for a provider's failure and for the roles (`apps/app`'s `i18n/en.ts`:
// `err.*`, `tiers.*`, `reason.*`), as the app says them - never the provider's own text, which can
// quote the key.

import 'package:dudko_agent/dudko_agent.dart';

/// A failed key check or listing, in words (`toUserError` of a [ProviderError]).
String providerErrorText(Object error) {
  if (error is! ProviderError) {
    return 'The provider could not be reached. Check the connection; a browser extension can '
        'also block the request.';
  }
  final status = error.status;
  return switch (error.code) {
    'unauthorized' => 'The provider did not accept the key (401). Check that it was copied whole.',
    'forbidden' => 'The key has no access to this (403). Check its permissions.',
    'rate-limited' =>
      'The provider refused for now (429): too many requests, or the quota is used up.',
    'no-balance' =>
      'The provider refused: the balance of the account is used up (${status ?? 402}). Top it '
          'up with the provider and try again.',
    'not-found' => 'The provider does not know this address (404).',
    'server' => 'The provider answered with an error (${status ?? 500}). Try again in a while.',
    'bad-response' => 'The provider answered in a way the app did not expect.',
    'invalid-credential' =>
      'Some of the details are not in the form the provider uses. Check them and try again.',
    'no-models' ||
    'local-no-models' => 'The key works, but the provider lists no chat model that can use tools.',
    _ =>
      'The provider could not be reached. Check the connection; a browser extension can also '
          'block the request.',
  };
}

/// A role's name (`tiers.smart` / `medium` / `cheap`).
String tierName(String tier) => switch (tier) {
  'smart' => 'Smart',
  'medium' => 'Balanced',
  _ => 'Fast',
};

/// What a role does (`tiers.*Hint`).
String tierHint(String tier) => switch (tier) {
  'smart' => 'Plans the work and writes the answer.',
  'medium' => 'Does most of the work.',
  _ => 'Simple steps, at the lowest cost.',
};

/// Why a model got its role (`reason.*`).
String reasonText(PickReason r) => switch (r.code) {
  'newest' when r.preview == true => 'newest ${r.family}, a preview',
  'newest' => 'newest ${r.family}',
  'cheapest' => 'lowest price among models that use tools',
  'priciest' => 'highest price, so likely the most capable',
  'middle' => 'priced between the other two',
  'nearest' => 'the closest one left',
  'reused' => 'the same as ${tierName(r.of ?? 'smart')}',
  'only' => 'the only suitable model',
  'override' => 'your choice',
  'across' when r.across != null =>
    '${reasonText(r.across!)}, the best of your providers for this role',
  _ => '',
};

/// A count of tokens the way the app writes it (`1,048,576`).
String groupedNumber(int n) {
  final s = n.toString();
  final out = StringBuffer();
  for (var i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 == 0) out.write(',');
    out.write(s[i]);
  }
  return out.toString();
}

const _months = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/// A listing's date (`tiers.updated`'s `{date}`: the day, the month, the year).
String listingDate(int ms) {
  final d = DateTime.fromMillisecondsSinceEpoch(ms);
  return '${_months[d.month - 1]} ${d.day}, ${d.year}';
}

/// Where a provider's keys are made, and what one looks like (the app's `ProviderDef`).
const keyPages = {
  'google': (url: 'https://aistudio.google.com/apikey', placeholder: 'AIza…'),
  'anthropic': (url: 'https://console.anthropic.com/settings/keys', placeholder: 'sk-ant-…'),
  'openai': (url: 'https://platform.openai.com/api-keys', placeholder: 'sk-…'),
  'openrouter': (url: 'https://openrouter.ai/keys', placeholder: 'sk-or-…'),
  'deepseek': (url: 'https://platform.deepseek.com/api_keys', placeholder: 'sk-…'),
  'qwen': (
    url: 'https://www.alibabacloud.com/help/en/model-studio/get-api-key',
    placeholder: 'sk-…',
  ),
  'kimi': (url: 'https://platform.kimi.ai/console/api-keys', placeholder: 'sk-…'),
};
