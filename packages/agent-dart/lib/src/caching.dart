// Prompt caching (`caching.ts`). Every stage's SYSTEM prompt holds only run-stable content
// (role, domain context, skills, tool catalogue) and the dynamic parts go to the user prompt -
// so OpenAI's and Gemini's automatic prefix caches hit. Anthropic caches only behind an explicit
// breakpoint, placed on the system block and - in a tool loop - on the newest message; OpenAI
// additionally routes by `prompt_cache_key`. Other providers ignore option keys that are not
// theirs.

import 'llm/model.dart';

/// `config.promptCaching` as an object (`{ ttl?, key? }`): caching on, with Anthropic's cache
/// lifetime and / or OpenAI's routing key. `true` / `false` are the plain switch.
class PromptCaching {
  const PromptCaching({this.ttl, this.key});

  /// Anthropic's cache lifetime: '5m' (the API's default) or '1h'.
  final String? ttl;

  /// OpenAI's cache routing key. Default `<clientName>:<stage>`.
  final String? key;
}

/// `ResolvedCaching`.
class ResolvedCaching {
  const ResolvedCaching({required this.enabled, this.ttl, this.key});
  final bool enabled;
  final String? ttl;
  final String? key;

  static const off = ResolvedCaching(enabled: false);
}

/// `resolveCaching`: null and `true` are on, `false` off, a [PromptCaching] on with its options.
/// Anything else, or a ttl that is not '5m' / '1h', is a configuration error.
ResolvedCaching resolveCaching(Object? setting) {
  if (setting == false) return ResolvedCaching.off;
  if (setting == null || setting == true) return const ResolvedCaching(enabled: true);
  if (setting is PromptCaching) {
    if (setting.ttl != null && setting.ttl != '5m' && setting.ttl != '1h') {
      throw ArgumentError("promptCaching.ttl must be '5m' or '1h'");
    }
    return ResolvedCaching(enabled: true, ttl: setting.ttl, key: setting.key);
  }
  throw ArgumentError('promptCaching must be a bool or a PromptCaching');
}

/// An Anthropic cache breakpoint, as the Messages API takes it (`cache_control`).
Map<String, Object?> cacheBreakpoint([String? ttl]) => {'type': 'ephemeral', 'ttl': ?ttl};

/// Call-level provider options for caching (`cachingProviderOptions`): OpenAI's cache routing
/// key, and - this port's way of carrying the ttl to the Anthropic provider, which places the
/// breakpoints itself - `anthropic.cacheControl`. Null when caching is off.
ProviderOptionsMap? cachingProviderOptions(
  ResolvedCaching caching,
  String clientName,
  String stage,
) => caching.enabled
    ? {
        'openai': {'promptCacheKey': caching.key ?? '$clientName:$stage'},
        if (caching.ttl != null) 'anthropic': {'cacheControl': cacheBreakpoint(caching.ttl)},
      }
    : null;
